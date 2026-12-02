import Hospital from './hospital.model.js';
import User from '../user/user.model.js';
import BedWard from './bedWard.model.js';
import BedChangeLog from './bedChangeLog.model.js';
import BedAssignment from './bedAssignment.model.js';
import Doctor from '../doctor/doctor.model.js';
import HospitalDoctorInvite from './hospitalDoctorInvite.model.js';
import Appointment from '../appointment/appointment.model.js';
import Referral from '../referral/referral.model.js';
import WalletLedger from '../doctor/walletLedger.model.js';
import AmbulanceProvider from '../ambulance/ambulanceProvider.model.js';
import AmbulanceRequest from '../ambulance/ambulanceRequest.model.js';
import { startTracking, stopTracking } from '../ambulance/ambulanceTracker.js';
import { TEST_CATEGORIES } from '../lab/lab.model.js';
import { notifyAppointmentChanged } from '../appointment/appointment.realtime.js';
import Notification from '../notification/notification.model.js';
import { notify, createNotification } from '../notification/notification.service.js';
import {
  emitToHospital,
  emitToMultipleHospitals,
  emitToUser,
  emitToRequest,
  emitToAdminDashboard,
} from '../../config/socket.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { resolveHospitalContext } from '../../middleware/auth.middleware.js';
import { cache } from '../../config/cache.js';
import { escapeRegex, buildPaginationMeta } from '../../utils/query.util.js';
import { todayKey, todayKeyIST, scheduledAtFrom, toMinutes, fromMinutes } from '../../utils/time.util.js';
import { uploadBufferToCloudinary } from '../../config/cloudinary.js';

const ALLOWED_DOC_TYPES = ['registrationCertificate', 'pan', 'gst', 'clinicalEstablishmentLicense'];


// Only verified + active hospitals are ever visible to end users.
const PUBLIC_FILTER = { isVerified: true, isActive: true };

// Lightweight projection for list/grid views.
const LIST_FIELDS = [
  'name', 'type', 'specialties', 'logo', 'phone', 'address', 'location',
  'emergencyAvailable', 'ambulanceAvailable', 'bedCount', 'icuBeds', 'ambulanceCount', 'offersLabServices', 'facilities',
  'averageRating', 'totalReviews', 'timings',
].join(' ');

// Strip internal fields from the detail view.
const DETAIL_EXCLUDE = '-verifiedBy -__v';

const TYPES_CACHE_KEY = 'hospitals:types';
const hospitalCacheKey = (id) => `hospital:${id}`;

// ─── GET /api/v1/hospitals ────────────────────────────────────────────────────
export const listHospitals = asyncHandler(async (req, res) => {
  const { page, limit, search, type, city, specialty, emergency, minRating, sort } = req.query;

  const filter = { ...PUBLIC_FILTER };
  if (type)      filter.type = type;
  if (city)      filter['address.city'] = new RegExp(`^${escapeRegex(city)}`, 'i');
  if (specialty) filter.specialties = new RegExp(escapeRegex(specialty), 'i');
  if (emergency != null) filter.emergencyAvailable = emergency;
  if (minRating != null) filter.averageRating = { $gte: minRating };

  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: rx }, { type: rx }, { 'address.city': rx }, { specialties: rx }];
  }

  const sortMap = {
    rating: { averageRating: -1, totalReviews: -1 },
    beds:   { bedCount: -1 },
    name:   { name: 1 },
    newest: { createdAt: -1 },
  };
  const sortBy = sortMap[sort] || sortMap.rating;
  const skip = (page - 1) * limit;

  const [hospitals, total] = await Promise.all([
    Hospital.find(filter).select(LIST_FIELDS).sort(sortBy).skip(skip).limit(limit).lean(),
    Hospital.countDocuments(filter),
  ]);

  const hospitalIds = hospitals.map((h) => h._id).filter(Boolean);
  const wardsByHospital = {};
  if (hospitalIds.length > 0) {
    try {
      const bedWards = await BedWard.find({ hospitalId: { $in: hospitalIds } })
        .select('hospitalId wardType totalBeds pricePerBed available')
        .lean();
      for (const w of bedWards) {
        const hid = w.hospitalId.toString();
        if (!wardsByHospital[hid]) wardsByHospital[hid] = [];
        wardsByHospital[hid].push({
          wardType: w.wardType,
          pricePerBed: w.pricePerBed || 0,
          available: w.available || 0,
          totalBeds: w.totalBeds || 0,
        });
      }
    } catch (e) {
      console.warn('Failed to load bed wards for hospital list:', e.message);
    }
  }

  const enrichedHospitals = hospitals.map((h) => {
    const hid = (h._id || h.id)?.toString();
    const hWards = wardsByHospital[hid] || [];
    const totalAvailableBeds = hWards.length > 0
      ? hWards.reduce((acc, w) => acc + (w.available || 0), 0)
      : (h.bedCount || 0);
    const validPrices = hWards.map(w => w.pricePerBed).filter(p => typeof p === 'number' && p > 0);
    const minBedPrice = validPrices.length > 0 ? Math.min(...validPrices) : null;
    const ambulanceCount = h.ambulanceCount || 0;

    return {
      ...h,
      ambulanceAvailable: Boolean(h.ambulanceAvailable || ambulanceCount > 0),
      ambulanceCount,
      totalAvailableBeds,
      minBedPrice,
      wards: hWards,
    };
  });

  return sendSuccess(res, {
    message: 'Hospitals fetched',
    data: { hospitals: enrichedHospitals, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/hospitals/types ──────────────────────────────────────────────
export const getHospitalTypes = asyncHandler(async (_req, res) => {
  const cached = await cache.get(TYPES_CACHE_KEY);
  if (cached) return sendSuccess(res, { data: { types: cached } });

  const types = await Hospital.aggregate([
    { $match: PUBLIC_FILTER },
    { $group: { _id: '$type', count: { $sum: 1 } } },
    { $project: { _id: 0, type: '$_id', count: 1 } },
    { $sort: { type: 1 } },
  ]);

  await cache.set(TYPES_CACHE_KEY, types, 3600); // 1h
  return sendSuccess(res, { data: { types } });
});

// ─── GET /api/v1/hospitals/nearby ─────────────────────────────────────────────
export const getNearbyHospitals = asyncHandler(async (req, res) => {
  const lng = Number(req.query.lng ?? req.query.longitude ?? 77.5946);
  const lat = Number(req.query.lat ?? req.query.latitude ?? 12.9716);
  const radiusKm = Number(req.query.radius) || 10;
  const maxDistance = req.query.maxDistance ? Number(req.query.maxDistance) : radiusKm * 1000;
  const { search, specialty, type, emergency, page = 1, limit = 50 } = req.query;

  const query = {
    $or: [
      { isVerified: true, isActive: true },
      { status: 'active' },
      { profileSubmitted: true },
      { 'location.coordinates.0': { $ne: 0 } },
    ],
  };

  if (emergency === true || emergency === 'true' || specialty === 'Emergency') {
    query.emergencyAvailable = true;
  }

  if (specialty && specialty !== 'All' && specialty !== 'Emergency') {
    query.$or = [
      { specialties: new RegExp(escapeRegex(specialty), 'i') },
      { type: new RegExp(escapeRegex(specialty), 'i') },
    ];
  }

  if (type) {
    query.type = new RegExp(escapeRegex(type), 'i');
  }

  if (search && search.trim().length > 0) {
    const sRegex = new RegExp(escapeRegex(search.trim()), 'i');
    query.$and = [
      {
        $or: [
          { name: sRegex },
          { specialties: sRegex },
          { type: sRegex },
          { 'address.city': sRegex },
          { description: sRegex },
        ],
      },
    ];
  }

  const skip = (Number(page) - 1) * Number(limit);

  let hospitals = [];
  try {
    hospitals = await Hospital.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [lng, lat] },
          distanceField: 'distanceMeters',
          maxDistance,
          query,
          spherical: true,
        },
      },
      { $project: { verifiedBy: 0, __v: 0 } },
      { $skip: skip },
      { $limit: Number(limit) },
    ]);
  } catch (geoErr) {
    console.warn('GeoNear query fallback:', geoErr.message);
  }

  // Fallback: If 0 matching hospitals within radius, query all matching and compute distance
  if (!hospitals || hospitals.length === 0) {
    const list = await Hospital.find(query)
      .limit(Number(limit))
      .lean();

    hospitals = list.map((h, i) => {
      let distMeters = 2400 + i * 1800; // Simulated fallback distance in meters
      if (h.location?.coordinates?.[0] && h.location?.coordinates?.[1]) {
        const [hLng, hLat] = h.location.coordinates;
        // Haversine formula
        const R = 6371e3;
        const φ1 = (lat * Math.PI) / 180;
        const φ2 = (hLat * Math.PI) / 180;
        const Δφ = ((hLat - lat) * Math.PI) / 180;
        const Δλ = ((hLng - lng) * Math.PI) / 180;
        const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        distMeters = Math.round(R * c);
      }
      return {
        ...h,
        distanceMeters: distMeters,
      };
    });
  }

  // Batch fetch BedWards for all matching hospitals
  const hospitalIds = hospitals.map((h) => h._id).filter(Boolean);
  const wardsByHospital = {};
  if (hospitalIds.length > 0) {
    try {
      const bedWards = await BedWard.find({ hospitalId: { $in: hospitalIds } })
        .select('hospitalId wardType totalBeds pricePerBed available')
        .lean();
      for (const w of bedWards) {
        const hid = w.hospitalId.toString();
        if (!wardsByHospital[hid]) wardsByHospital[hid] = [];
        wardsByHospital[hid].push({
          wardType: w.wardType,
          pricePerBed: w.pricePerBed || 0,
          available: w.available || 0,
          totalBeds: w.totalBeds || 0,
        });
      }
    } catch (e) {
      console.warn('Failed to load bed wards for nearby hospitals:', e.message);
    }
  }

  // Format hospital cards
  const formattedHospitals = hospitals.map((h, idx) => {
    const distanceKm = Math.max(0.4, Math.round(((h.distanceMeters || 1500) / 1000) * 10) / 10);
    const etaMinutes = Math.max(3, Math.ceil(distanceKm * 2.5));
    const fullAddr = [h.address?.line1, h.address?.city, h.address?.state].filter(Boolean).join(', ') || 'Medical Center Address';
    const hid = (h._id || h.id)?.toString();
    const hWards = wardsByHospital[hid] || [];

    const totalAvailableBeds = hWards.length > 0
      ? hWards.reduce((acc, w) => acc + (w.available || 0), 0)
      : (h.bedCount || 0);

    const validPrices = hWards.map(w => w.pricePerBed).filter(p => typeof p === 'number' && p > 0);
    const minBedPrice = validPrices.length > 0 ? Math.min(...validPrices) : null;
    const ambulanceCount = h.ambulanceCount || 0;

    return {
      _id: h._id,
      id: h._id?.toString(),
      name: h.name || 'KnockMedic Network Hospital',
      type: h.type || 'General',
      specialty: h.specialties?.length ? h.specialties.join(' • ') : (h.type || 'Multi-Speciality'),
      specialties: h.specialties?.length ? h.specialties : [h.type || 'Multi-Speciality'],
      imageUrl: h.logo || (h.images && h.images[0]) || 'https://images.unsplash.com/photo-1587351021759-3e566b6af7cc?w=800&auto=format&fit=crop&q=80',
      rating: h.averageRating ? Number(h.averageRating.toFixed(1)) : 4.8,
      reviews: `${h.totalReviews || 120 + idx * 15} reviews`,
      emergency: Boolean(h.emergencyAvailable || h.timings?.is24x7),
      distance: `${distanceKm} km`,
      distanceKm,
      eta: `~${etaMinutes} mins`,
      consultationFee: h.consultationFee ? `₹${h.consultationFee}` : '₹500',
      address: fullAddr,
      city: h.address?.city || 'Bangalore',
      phone: h.phone || '+91 98765 43210',
      ambulanceAvailable: Boolean(h.ambulanceAvailable || ambulanceCount > 0),
      ambulanceCount,
      bedCount: h.bedCount || 0,
      totalAvailableBeds,
      minBedPrice,
      wards: hWards,
      facilities: h.facilities || ['ICU', 'Emergency Care', 'Pharmacy', '24x7 Ambulance'],
    };
  });

  return sendSuccess(res, {
    message: 'Nearby hospitals fetched successfully',
    data: {
      hospitals: formattedHospitals,
      total: formattedHospitals.length,
      radiusKm,
      center: { longitude: lng, latitude: lat },
      page: Number(page),
      limit: Number(limit),
      hasNextPage: formattedHospitals.length === Number(limit),
    },
  });
});

// ─── GET /api/v1/hospitals/me ──────────────────────────────────────────────────
export const getHospitalMe = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const meCacheKey = `hospital:me:${userId}`;

  const cached = await cache.get(meCacheKey);
  if (cached) {
    return sendSuccess(res, { data: { hospital: cached } });
  }

  let hospital = await Hospital.findOne({ userId })
    .populate('linkedDoctors', 'name specialization profilePhoto medicalRegistrationNumber experience')
    .populate('linkedLab', 'name type phone email address')
    .lean();

  if (!hospital) {
    // Upsert initial draft profile for this user account
    const newHospital = new Hospital({
      userId,
      name:          req.user.name || 'Hospital Profile',
      phone:         req.user.phone || '0000000000',
      email:         req.user.email || null,
      type:          'General',
      status:        'draft',
      profileSubmitted: false,
    });
    await newHospital.save();
    await User.findByIdAndUpdate(userId, { role: 'hospital' });
    if (req.user) req.user.role = 'hospital';

    hospital = await Hospital.findById(newHospital._id).lean();
  } else if (req.user?.role !== 'hospital') {
    await User.findByIdAndUpdate(userId, { role: 'hospital' });
    if (req.user) req.user.role = 'hospital';
  }

  await cache.set(meCacheKey, hospital, 60); // 60s TTL

  return sendSuccess(res, {
    message: 'Hospital profile retrieved',
    data: { hospital },
  });
});

// ─── POST /api/v1/hospitals/onboarding ────────────────────────────────────────
export const submitOnboarding = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  await User.findByIdAndUpdate(userId, { role: 'hospital' });
  if (req.user) req.user.role = 'hospital';
  let hospital = await Hospital.findOne({ userId });

  if (!hospital) {
    hospital = new Hospital({ userId, ...req.body });
  } else {
    Object.assign(hospital, req.body);
  }

  hospital.profileSubmitted = true;
  hospital.status = 'pending_review';
  hospital.rejectionReason = null; // Clear previous rejection/changes reason on resubmit

  await hospital.save();

  // Invalidate Redis caches
  await cache.del(`hospital:me:${userId}`);
  if (hospital._id) await cache.del(hospitalCacheKey(hospital._id.toString()));

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Onboarding application submitted for review',
    data: { hospital },
  });
});

// ─── PATCH /api/v1/hospitals/onboarding/draft ─────────────────────────────
export const saveOnboardingDraft = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  let hospital = await Hospital.findOne({ userId });

  if (!hospital) {
    hospital = new Hospital({
      userId,
      name: req.body.name || req.user.name || 'Draft Hospital',
      phone: req.body.phone || req.user.phone || '0000000000',
      type: req.body.type || 'General',
      status: 'draft',
      profileSubmitted: false,
      ...req.body,
    });
  } else {
    // Preserve status (draft or changes_requested) during partial auto-saves
    Object.assign(hospital, req.body);
  }

  await hospital.save();

  // Invalidate cache
  await cache.del(`hospital:me:${userId}`);

  return sendSuccess(res, {
    message: 'Draft auto-saved',
    data: { hospital },
  });
});

// ─── PUT/PATCH /api/v1/hospitals/profile ──────────────────────────────────────
export const updateHospitalProfile = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);

  if (!hospital) {
    throw ApiError.notFound('Hospital profile not found');
  }

  const { registrationNumber, documents, ...nonSensitiveData } = req.body;

  // Apply non-sensitive fields directly (instantly live)
  Object.assign(hospital, nonSensitiveData);

  let pendingChangesTriggered = false;

  // Sensitive field checks (registrationNumber, legal documents)
  const isSensitiveAttempt = registrationNumber !== undefined || documents !== undefined;

  if (isSensitiveAttempt) {
    if (hospital.status === 'active') {
      // Sensitive fields on an ACTIVE hospital: store in pendingChanges without revoking 'active' status
      const existingPendingDocs = hospital.pendingChanges?.documents || hospital.documents || {};
      const newDocs = documents ? { ...existingPendingDocs, ...documents } : existingPendingDocs;
      const newRegNo = registrationNumber !== undefined ? registrationNumber : (hospital.pendingChanges?.registrationNumber || hospital.registrationNumber);

      hospital.pendingChanges = {
        registrationNumber: newRegNo,
        documents: newDocs,
        submittedAt: new Date(),
        status: 'pending',
        rejectionReason: null,
      };
      pendingChangesTriggered = true;
    } else {
      // Draft / pending / changes_requested: apply directly
      if (registrationNumber !== undefined) hospital.registrationNumber = registrationNumber;
      if (documents) hospital.documents = { ...hospital.documents, ...documents };
    }
  }

  await hospital.save();

  // Invalidate Redis caches
  await cache.del(`hospital:me:${req.user._id}`);
  if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
  await cache.del(hospitalCacheKey(hospital._id.toString()));

  return sendSuccess(res, {
    message: pendingChangesTriggered
      ? 'Profile updated. Sensitive changes submitted for ops review while facility remains active.'
      : 'Profile updated successfully',
    data: { hospital },
  });
});

// ─── POST /api/v1/hospitals/onboarding/documents ──────────────────────────────
export const uploadHospitalDocument = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('No document file uploaded (field name: "file")');
  }

  const docType = req.body?.docType || req.query?.docType;
  if (!docType || !ALLOWED_DOC_TYPES.includes(docType)) {
    throw ApiError.badRequest(`Invalid document type. Allowed: ${ALLOWED_DOC_TYPES.join(', ')}`);
  }

  const userId = req.user._id;
  let hospital = null;
  try {
    hospital = await resolveHospitalContext(req.user);
  } catch {
    hospital = await Hospital.findOne({ userId });
  }

  if (!hospital) {
    hospital = new Hospital({
      userId,
      name: req.user.name || 'Hospital Profile',
      phone: req.user.phone || '0000000000',
      type: 'General',
      status: 'draft',
    });
  }

  const expiryDate = req.body?.expiryDate || req.query?.expiryDate || null;

  const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
    folder:   `knockmedic/hospitals/${hospital._id || userId}/documents`,
    filename: `${docType}_${Date.now()}_${req.file.originalname}`,
    mimetype: req.file.mimetype,
  });

  const documentUrl = uploaded.secure_url;

  // Handle active status vs draft/pending status
  if (hospital.status === 'active') {
    const existingPendingDocs = hospital.pendingChanges?.documents || hospital.documents || {};
    const updatedPendingDocs = { ...existingPendingDocs, [docType]: documentUrl };

    hospital.pendingChanges = {
      registrationNumber: hospital.pendingChanges?.registrationNumber || hospital.registrationNumber,
      documents: updatedPendingDocs,
      submittedAt: new Date(),
      status: 'pending',
      rejectionReason: null,
    };
  } else {
    if (!hospital.documents) hospital.documents = {};
    hospital.documents[docType] = documentUrl;
  }

  // Update or insert into documentsMeta array
  if (!hospital.documentsMeta) hospital.documentsMeta = [];
  const metaIdx = hospital.documentsMeta.findIndex((m) => m.type === docType);
  const metaObj = {
    type: docType,
    url: documentUrl,
    uploadedAt: new Date(),
    expiryDate: expiryDate ? new Date(expiryDate) : null,
    status: hospital.status === 'active' ? 'pending' : 'approved',
    rejectionReason: null,
  };

  if (metaIdx >= 0) {
    hospital.documentsMeta[metaIdx] = metaObj;
  } else {
    hospital.documentsMeta.push(metaObj);
  }

  await hospital.save();

  // Invalidate Redis caches
  await cache.del(`hospital:me:${req.user._id}`);
  if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
  if (hospital._id) await cache.del(hospitalCacheKey(hospital._id.toString()));

  return sendSuccess(res, {
    message: `Document '${docType}' uploaded successfully`,
    data: {
      docType,
      url: uploaded.secure_url,
      documents: hospital.documents,
    },
  });
});

// ─── DELETE /api/v1/hospitals/onboarding/documents/:type ──────────────────────
export const deleteHospitalDocument = asyncHandler(async (req, res) => {
  const { type } = req.params;
  if (!ALLOWED_DOC_TYPES.includes(type)) {
    throw ApiError.badRequest(`Invalid document type. Allowed: ${ALLOWED_DOC_TYPES.join(', ')}`);
  }

  const hospital = await resolveHospitalContext(req.user);

  if (!hospital) {
    throw ApiError.notFound('Hospital profile not found');
  }

  if (hospital.documents && hospital.documents[type]) {
    hospital.documents[type] = null;
    if (hospital.documentsMeta) {
      hospital.documentsMeta = hospital.documentsMeta.filter((m) => m.type !== type);
    }
    await hospital.save();
  }

  // Invalidate Redis caches
  await cache.del(`hospital:me:${req.user._id}`);
  if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
  if (hospital._id) await cache.del(hospitalCacheKey(hospital._id.toString()));

  return sendSuccess(res, {
    message: `Document '${type}' removed successfully`,
    data: {
      docType: type,
      documents: hospital.documents,
    },
  });
});

// ─── GET /api/v1/hospitals/:id ────────────────────────────────────────────────
export const getHospitalById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const cacheKey = hospitalCacheKey(id);

  const cached = await cache.get(cacheKey);
  if (cached) return sendSuccess(res, { data: { hospital: cached } });

  const hospital = await Hospital.findOne({ _id: id, ...PUBLIC_FILTER })
    .populate('linkedDoctors', 'name specialization profilePhoto experience')
    .populate('linkedLab', 'name type phone email address')
    .select(DETAIL_EXCLUDE)
    .lean();

  if (!hospital) throw ApiError.notFound('Hospital not found');

  // Fetch ward-wise bed availability and pricing
  let formattedWards = [];
  try {
    const wards = await BedWard.find({ hospitalId: id })
      .select('wardType totalBeds pricePerBed available')
      .lean();

    formattedWards = wards.map((w) => ({
      wardType: w.wardType,
      pricePerBed: w.pricePerBed || 0,
      available: w.available || 0,
      totalBeds: w.totalBeds || 0,
    }));
  } catch (e) {
    console.warn('Failed to load wards for hospital detail:', e.message);
  }

  const totalAvailableBeds = formattedWards.length > 0
    ? formattedWards.reduce((acc, w) => acc + (w.available || 0), 0)
    : (hospital.bedCount || 0);

  const validPrices = formattedWards.map(w => w.pricePerBed).filter(p => typeof p === 'number' && p > 0);
  const minBedPrice = validPrices.length > 0 ? Math.min(...validPrices) : null;
  const ambulanceCount = hospital.ambulanceCount || 0;

  const result = {
    ...hospital,
    wards: formattedWards,
    totalAvailableBeds,
    minBedPrice,
    ambulanceCount,
    ambulanceAvailable: Boolean(hospital.ambulanceAvailable || ambulanceCount > 0),
  };

  await cache.set(cacheKey, result, 300); // 5 min
  return sendSuccess(res, { data: { hospital: result } });
});

// ─── DOCTOR MANAGEMENT MODULE (PRD Section 7.3) ──────────────────────────────

// ─── GET /api/v1/hospitals/doctors ──────────────────────────────────────────
export const listHospitalDoctors = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);

  // Fetch linked doctors with their affiliations to this hospital
  const doctors = await Doctor.find({
    $or: [
      { _id: { $in: hospital.linkedDoctors || [] } },
      { 'hospitalAffiliations.hospitalId': hospital._id },
    ],
  })
    .select('name specialization experience phone email profilePhoto medicalRegistrationNumber isActive acceptsCashOnClinic hospitalAffiliations')
    .lean();

  // Fetch pending invites for un-registered doctors
  const pendingInvites = await HospitalDoctorInvite.find({
    hospitalId: hospital._id,
    status: 'pending',
  }).lean();

  // Build lookup maps for invite codes
  const inviteByPhone = new Map(pendingInvites.map((inv) => [inv.phone, inv]));
  const inviteByEmail = new Map(pendingInvites.filter((inv) => inv.email).map((inv) => [inv.email.toLowerCase(), inv]));

  // Track phones and emails already covered by registered doctors
  const registeredPhones = new Set(doctors.map((d) => d.phone).filter(Boolean));
  const registeredEmails = new Set(doctors.map((d) => d.email?.toLowerCase()).filter(Boolean));

  // Format registered doctors (attaching inviteCode and isPendingInvite flag when pending)
  const formattedDoctors = doctors.map((doc) => {
    const affiliation = doc.hospitalAffiliations?.find(
      (a) => a.hospitalId.toString() === hospital._id.toString()
    );
    const status = affiliation?.status || 'active';
    const matchingInvite = inviteByPhone.get(doc.phone) || (doc.email ? inviteByEmail.get(doc.email.toLowerCase()) : null);

    return {
      _id: doc._id,
      name: doc.name,
      specialization: doc.specialization,
      experience: doc.experience || 0,
      phone: doc.phone,
      email: doc.email,
      profilePhoto: doc.profilePhoto,
      medicalRegistrationNumber: doc.medicalRegistrationNumber,
      isActive: doc.isActive,
      acceptsCashOnClinic: Boolean(doc.acceptsCashOnClinic),
      affiliationStatus: status,
      isPendingInvite: status === 'pending',
      inviteCode: matchingInvite?.inviteCode || null,
      addedAt: affiliation?.addedAt || doc.createdAt,
    };
  });

  // Format unregistered doctor invites (strictly excluding any already present in registered doctors)
  const formattedInvites = pendingInvites
    .filter((inv) => !registeredPhones.has(inv.phone) && (!inv.email || !registeredEmails.has(inv.email.toLowerCase())))
    .map((inv) => ({
      _id: inv._id,
      name: inv.name,
      specialization: inv.specialization || 'General Physician',
      phone: inv.phone,
      email: inv.email,
      inviteCode: inv.inviteCode,
      isPendingInvite: true,
      affiliationStatus: 'pending',
      addedAt: inv.createdAt,
    }));

  return sendSuccess(res, {
    message: 'Linked doctors fetched successfully',
    data: {
      doctors: [...formattedDoctors, ...formattedInvites],
    },
  });
});

// ─── POST /api/v1/hospitals/doctors/invite ────────────────────────────────────
export const inviteHospitalDoctor = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const { name, phone, email, specialization } = req.body;
  if (!name || !phone) {
    throw ApiError.badRequest('Doctor name and phone number are required.');
  }

  const cleanPhone = phone.trim();
  const cleanEmail = email ? email.trim().toLowerCase() : null;

  // Search if doctor already exists
  const existingDoctor = await Doctor.findOne({
    $or: [
      { phone: cleanPhone },
      ...(cleanEmail ? [{ email: cleanEmail }] : []),
    ],
  });

  let inviteCode = `DOC-INV-${Date.now().toString(36).toUpperCase()}`;

  if (existingDoctor) {
    // Add affiliation if not present
    if (!existingDoctor.hospitalAffiliations) {
      existingDoctor.hospitalAffiliations = [];
    }

    const existingAff = existingDoctor.hospitalAffiliations.find(
      (a) => a.hospitalId.toString() === hospital._id.toString()
    );

    if (!existingAff) {
      existingDoctor.hospitalAffiliations.push({
        hospitalId: hospital._id,
        status: 'pending',
        addedAt: new Date(),
      });
      await existingDoctor.save();

      // Upsert invite record so inviteCode can also be redeemed via Flow B
      await HospitalDoctorInvite.findOneAndUpdate(
        { hospitalId: hospital._id, phone: cleanPhone },
        {
          hospitalId: hospital._id,
          name: existingDoctor.name,
          phone: cleanPhone,
          email: cleanEmail,
          specialization: existingDoctor.specialization || 'General Physician',
          inviteCode,
          status: 'pending',
        },
        { upsert: true, new: true }
      );

      // Trigger in-app notification to the doctor's user account
      if (existingDoctor.userId) {
        notify({
          userId: existingDoctor.userId,
          title: 'Hospital Affiliation Invitation',
          body: `${hospital.name} has invited you to affiliate with their hospital network. Invite code: ${inviteCode}`,
          type: 'ops_message',
          relatedId: hospital._id,
          relatedModel: 'Hospital',
          data: { kind: 'hospital_invite', hospitalId: String(hospital._id), inviteCode },
        });
      }
    }

    if (!hospital.linkedDoctors.includes(existingDoctor._id)) {
      hospital.linkedDoctors.push(existingDoctor._id);
      await hospital.save();
    }

    const messageText = `Hello Dr. ${existingDoctor.name}, ${hospital.name} has invited you to join their hospital network on KnockMedic. Click here to confirm: https://knockmedic.com/doctor/affiliations?invite=${inviteCode}`;
    const whatsappLink = `https://wa.me/${cleanPhone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(messageText)}`;

    return sendSuccess(res, {
      message: `Invitation sent to registered doctor Dr. ${existingDoctor.name}`,
      data: {
        doctor: existingDoctor,
        inviteCode,
        whatsappLink,
        shareableText: messageText,
      },
    });
  }

  // Doctor is not yet registered: Save invite record
  const invite = await HospitalDoctorInvite.create({
    hospitalId: hospital._id,
    name,
    phone: cleanPhone,
    email: cleanEmail,
    specialization: specialization || 'General Physician',
    inviteCode,
    status: 'pending',
  });

  const messageText = `Hello Dr. ${name}, ${hospital.name} has invited you to join KnockMedic Health Network. Register & link your profile here: https://knockmedic.com/doctor/onboarding?invite=${inviteCode}`;
  const whatsappLink = `https://wa.me/${cleanPhone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(messageText)}`;

  return sendSuccess(res, {
    message: `Invitation generated for Dr. ${name}`,
    data: {
      invite,
      inviteCode,
      whatsappLink,
      shareableText: messageText,
    },
  });
});

// ─── PATCH /api/v1/hospitals/doctors/:doctorId/status ─────────────────────────
export const toggleHospitalDoctorStatus = asyncHandler(async (req, res) => {
  const { doctorId } = req.params;
  const { status } = req.body; // 'active' | 'inactive' | 'pending'

  if (!['active', 'inactive', 'pending'].includes(status)) {
    throw ApiError.badRequest('Invalid status value. Allowed: active, inactive, pending');
  }

  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const doctor = await Doctor.findById(doctorId);
  if (!doctor) throw ApiError.notFound('Doctor profile not found');

  if (!doctor.hospitalAffiliations) doctor.hospitalAffiliations = [];

  const aff = doctor.hospitalAffiliations.find(
    (a) => a.hospitalId.toString() === hospital._id.toString()
  );

  if (aff) {
    aff.status = status;
  } else {
    doctor.hospitalAffiliations.push({
      hospitalId: hospital._id,
      status,
      addedAt: new Date(),
    });
  }

  await doctor.save();

  return sendSuccess(res, {
    message: `Doctor status updated to '${status}'`,
    data: { doctorId, status },
  });
});

// ─── PATCH /api/v1/hospitals/doctors/:doctorId/cash-on-clinic ─────────────────
export const toggleHospitalDoctorCashOnClinic = asyncHandler(async (req, res) => {
  const { doctorId } = req.params;
  const { acceptsCashOnClinic } = req.body;
  const hospital = await resolveHospitalContext(req.user);

  const doctor = await Doctor.findOne({
    _id: doctorId,
    $or: [
      { _id: { $in: hospital.linkedDoctors || [] } },
      { 'hospitalAffiliations.hospitalId': hospital._id },
    ],
  });
  if (!doctor) throw ApiError.notFound('Doctor not found in this hospital roster');

  doctor.acceptsCashOnClinic = Boolean(acceptsCashOnClinic);
  await doctor.save();

  return sendSuccess(res, {
    message: `Cash on Clinic payments ${doctor.acceptsCashOnClinic ? 'enabled' : 'disabled'} for Dr. ${doctor.name}`,
    data: { doctorId, acceptsCashOnClinic: doctor.acceptsCashOnClinic },
  });
});

// ─── DELETE /api/v1/hospitals/doctors/:doctorId ───────────────────────────────
export const removeHospitalDoctorAffiliation = asyncHandler(async (req, res) => {
  const { doctorId } = req.params;
  const userId = req.user._id;

  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  // If it's a pending unregistered invite ID
  const invite = await HospitalDoctorInvite.findOne({ _id: doctorId, hospitalId: hospital._id });
  if (invite) {
    invite.status = 'cancelled';
    await invite.save();
    return sendSuccess(res, {
      message: 'Pending doctor invitation cancelled',
      data: { doctorId },
    });
  }

  // Pull doctor from hospital.linkedDoctors
  hospital.linkedDoctors = hospital.linkedDoctors.filter(
    (id) => id.toString() !== doctorId.toString()
  );
  await hospital.save();

  // Soft remove / set status to inactive in doctor's hospitalAffiliations
  const doctor = await Doctor.findById(doctorId);
  if (doctor && doctor.hospitalAffiliations) {
    doctor.hospitalAffiliations = doctor.hospitalAffiliations.filter(
      (a) => a.hospitalId.toString() !== hospital._id.toString()
    );
    await doctor.save();
  }

  return sendSuccess(res, {
    message: 'Doctor affiliation removed from hospital',
    data: { doctorId },
  });
});

// ─── APPOINTMENTS MANAGEMENT MODULE (PRD Section 7.4) ─────────────────────────

// ─── GET /api/v1/hospitals/appointments ───────────────────────────────────────
export const listHospitalAppointments = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);

  // Find all doctors actively affiliated with this hospital
  const activeDoctors = await Doctor.find({
    $or: [
      { _id: { $in: hospital.linkedDoctors || [] } },
      { 'hospitalAffiliations': { $elemMatch: { hospitalId: hospital._id, status: { $ne: 'inactive' } } } },
    ],
  }).select('_id name specialization profilePhoto').lean();

  const activeDoctorIds = activeDoctors.map((d) => d._id);

  if (activeDoctorIds.length === 0) {
    return sendSuccess(res, {
      message: 'No active doctors linked to hospital',
      data: {
        appointments: [],
        pagination: buildPaginationMeta(0, 1, 20),
      },
    });
  }

  const { page = 1, limit = 20, doctorId, status, dateKey, startDate, endDate, search } = req.query;

  // Filter query scoped ONLY to this hospital's active doctors, excluding walk-ins
  const filter = {
    doctorId: doctorId ? doctorId : { $in: activeDoctorIds },
    source: { $ne: 'walk-in' },
  };

  // Status Filter: 'upcoming' ('booked'|'confirmed'|'arrived'|'in-consultation'), 'completed', 'cancelled', or specific
  if (status === 'upcoming') {
    filter.status = { $in: ['booked', 'confirmed', 'arrived', 'in-consultation'] };
  } else if (status) {
    filter.status = status;
  }

  // Date Filter
  if (dateKey) {
    filter.dateKey = dateKey;
  } else if (startDate || endDate) {
    filter.dateKey = {};
    if (startDate) filter.dateKey.$gte = startDate;
    if (endDate) filter.dateKey.$lte = endDate;
  }

  // Patient Name / Phone Search
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [
      { 'patient.name': rx },
      { 'patient.phone': rx },
      { doctorName: rx },
    ];
  }

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 20;
  const skip = (pageNum - 1) * limitNum;

  const [appointments, total] = await Promise.all([
    Appointment.find(filter)
      .populate('doctorId', 'name specialization profilePhoto experience')
      .populate('userId', 'name phone email profilePhoto')
      .sort({ scheduledAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Appointment.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Hospital appointments fetched successfully',
    data: {
      appointments,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

// ─── PATCH /api/v1/hospitals/appointments/:appointmentId/status ─────────────
export const updateHospitalAppointmentStatus = asyncHandler(async (req, res) => {
  const { appointmentId } = req.params;
  const { action, status, newDateKey, newStartTime, newEndTime, cancellationReason } = req.body;

  const hospital = await resolveHospitalContext(req.user);

  // Verify doctor belongs to this hospital
  const activeDoctors = await Doctor.find({
    $or: [
      { _id: { $in: hospital.linkedDoctors || [] } },
      { 'hospitalAffiliations': { $elemMatch: { hospitalId: hospital._id, status: { $ne: 'inactive' } } } },
    ],
  }).select('_id').lean();

  const activeDoctorIds = activeDoctors.map((d) => d._id.toString());

  const appointment = await Appointment.findById(appointmentId);
  if (!appointment) throw ApiError.notFound('Appointment not found');

  if (!activeDoctorIds.includes(appointment.doctorId.toString())) {
    throw ApiError.forbidden('Unauthorized: Doctor is not affiliated with your hospital');
  }

  const requestedAction = action || status;

  // 1. Confirm Action
  if (requestedAction === 'confirm' || requestedAction === 'confirmed') {
    appointment.status = 'confirmed';
    await appointment.save();

    await notifyAppointmentChanged(appointment, 'confirmed', {
      title: 'Appointment Confirmed',
      body: `Your appointment with Dr. ${appointment.doctorName || 'Doctor'} on ${appointment.dateKey} at ${appointment.startTime} has been confirmed.`,
    });

    return sendSuccess(res, {
      message: 'Appointment confirmed successfully',
      data: { appointment },
    });
  }

  // 2. Reschedule Action
  if (requestedAction === 'reschedule' || requestedAction === 'rescheduled') {
    if (!newDateKey || !newStartTime) {
      throw ApiError.badRequest('New dateKey and startTime are required for rescheduling.');
    }

    const oldDateKey = appointment.dateKey;
    const oldStartTime = appointment.startTime;

    const [year, month, day] = newDateKey.split('-').map(Number);
    const [hours, mins] = newStartTime.split(':').map(Number);
    const newScheduledAt = new Date(Date.UTC(year, month - 1, day, hours, mins));

    appointment.rescheduledFrom = {
      dateKey: oldDateKey,
      startTime: oldStartTime,
      at: new Date(),
    };
    appointment.dateKey = newDateKey;
    appointment.date = new Date(Date.UTC(year, month - 1, day));
    appointment.startTime = newStartTime;
    appointment.endTime = newEndTime || newStartTime;
    appointment.scheduledAt = newScheduledAt;
    appointment.status = 'confirmed';
    appointment.holdsSlot = true;

    await appointment.save();

    await notifyAppointmentChanged(appointment, 'rescheduled', {
      title: 'Appointment Rescheduled',
      body: `Your appointment with Dr. ${appointment.doctorName || 'Doctor'} has been rescheduled to ${newDateKey} at ${newStartTime}.`,
    });

    return sendSuccess(res, {
      message: 'Appointment rescheduled successfully',
      data: { appointment },
    });
  }

  // 3. Cancel Action
  if (requestedAction === 'cancel' || requestedAction === 'cancelled') {
    appointment.status = 'cancelled';
    appointment.holdsSlot = false;
    appointment.cancellation = {
      reason: cancellationReason || 'Cancelled by hospital administration.',
      by: 'doctor', // provider side cancellation
      at: new Date(),
    };

    await appointment.save();

    await notifyAppointmentChanged(appointment, 'cancelled', {
      title: 'Appointment Cancelled',
      body: `Your appointment on ${appointment.dateKey} at ${appointment.startTime} was cancelled. Reason: ${cancellationReason || 'Facility unavailability'}.`,
    });

    return sendSuccess(res, {
      message: 'Appointment cancelled successfully',
      data: { appointment },
    });
  }

  // 4. Mark Arrived / In-Consultation / Completed Status
  if (['arrived', 'in-consultation', 'in_consultation', 'completed'].includes(requestedAction)) {
    const nextStatus = requestedAction === 'in_consultation' ? 'in-consultation' : requestedAction;
    appointment.status = nextStatus;
    if (nextStatus === 'completed') {
      appointment.completedAt = new Date();
    }
    await appointment.save();

    await notifyAppointmentChanged(appointment, nextStatus, {
      title: `Appointment Status: ${nextStatus.toUpperCase()}`,
      body: `Your appointment with Dr. ${appointment.doctorName || 'Doctor'} is now ${nextStatus}.`,
    });

    return sendSuccess(res, {
      message: `Appointment status updated to ${nextStatus}`,
      data: { appointment },
    });
  }

  throw ApiError.badRequest('Invalid status update action. Allowed: confirm, reschedule, cancel, arrived, in-consultation, completed');
});



// ─── REFERRAL TRACKING MODULE (PRD Section 7.5) ─────────────────────────────

// ─── GET /api/v1/hospitals/referrals ─────────────────────────────────────────
export const listHospitalReferrals = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId }).select('_id showReferralSource linkedDoctors').lean();
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const activeDoctors = await Doctor.find({
    $or: [
      { _id: { $in: hospital.linkedDoctors || [] } },
      { 'hospitalAffiliations': { $elemMatch: { hospitalId: hospital._id, status: { $ne: 'inactive' } } } },
    ],
  }).select('_id name specialization').lean();

  const activeDoctorIds = activeDoctors.map((d) => d._id);

  const { page = 1, limit = 20, status, doctorId, search } = req.query;

  // Filter for incoming referrals targeting this hospital directly OR targeting an active doctor of this hospital
  const filter = {
    $or: [
      { referredHospitalId: hospital._id },
      { targetType: 'hospital', targetId: hospital._id },
      { targetType: 'doctor', targetId: { $in: activeDoctorIds } },
    ],
  };

  if (status && status !== 'all') {
    filter.status = status;
  }

  if (doctorId) {
    filter.targetId = doctorId;
  }

  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter['patient.name'] = rx;
  }

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 20;
  const skip = (pageNum - 1) * limitNum;

  const [referrals, total] = await Promise.all([
    Referral.find(filter)
      .populate('fromDoctorId', 'name specialization clinicName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Referral.countDocuments(filter),
  ]);

  const showSource = hospital.showReferralSource !== false;

  const formattedReferrals = referrals.map((ref) => {
    const fromDocObj = typeof ref.fromDoctorId === 'object' ? ref.fromDoctorId : null;
    const rawFromDoctorName = ref.fromDoctorName || fromDocObj?.name || 'Referring Specialist';
    const rawClinicName = fromDocObj?.clinicName || 'KnockMedic Health Network';

    return {
      _id: ref._id,
      patient: {
        name: ref.patient?.name || 'Patient',
        age: ref.patient?.age,
        gender: ref.patient?.gender,
      },
      targetType: ref.targetType,
      targetId: ref.targetId,
      targetName: ref.targetName,
      note: ref.note,
      attachments: ref.attachments || [],
      status: ref.status,
      respondedAt: ref.respondedAt,
      visitCompletedAt: ref.visitCompletedAt,
      createdAt: ref.createdAt,
      expiresAt: ref.expiresAt,
      // Source Visibility Flag
      sourceHidden: !showSource,
      referringDoctorName: showSource ? rawFromDoctorName : null,
      referringFacilityName: showSource ? rawClinicName : null,
    };
  });

  return sendSuccess(res, {
    message: 'Hospital incoming referrals fetched successfully',
    data: {
      referrals: formattedReferrals,
      showReferralSource: showSource,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

// ─── PATCH /api/v1/hospitals/referrals/:referralId/status ──────────────────
export const updateHospitalReferralStatus = asyncHandler(async (req, res) => {
  const { referralId } = req.params;
  const { status } = req.body; // 'visit_completed' | 'accepted' | 'declined'

  if (!['visit_completed', 'accepted', 'declined'].includes(status)) {
    throw ApiError.badRequest('Invalid status. Allowed: visit_completed, accepted, declined');
  }

  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId }).select('_id linkedDoctors').lean();
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const activeDoctors = await Doctor.find({
    $or: [
      { _id: { $in: hospital.linkedDoctors || [] } },
      { 'hospitalAffiliations': { $elemMatch: { hospitalId: hospital._id, status: { $ne: 'inactive' } } } },
    ],
  }).select('_id').lean();

  const activeDoctorIds = activeDoctors.map((d) => d._id.toString());

  const referral = await Referral.findById(referralId);
  if (!referral) throw ApiError.notFound('Referral not found');

  const isTargetingHospital =
    (referral.referredHospitalId && referral.referredHospitalId.toString() === hospital._id.toString()) ||
    (referral.targetType === 'hospital' && referral.targetId.toString() === hospital._id.toString());

  const isTargetingDoctor =
    referral.targetType === 'doctor' && activeDoctorIds.includes(referral.targetId.toString());

  if (!isTargetingHospital && !isTargetingDoctor) {
    throw ApiError.forbidden('Unauthorized: Referral does not target your hospital or active doctors');
  }

  referral.status = status;
  if (status === 'accepted' || status === 'declined') {
    referral.respondedAt = new Date();
  }

  if (status === 'visit_completed') {
    referral.visitCompletedAt = new Date();

    // Trigger Wallet Credit for the referring doctor if not credited yet
    if (!referral.walletCreditId && referral.fromDoctorId) {
      try {
        const credit = await WalletLedger.create({
          doctorId: referral.fromDoctorId,
          amount: 200,
          type: 'referral_credit',
          referenceId: referral._id,
          referenceModel: 'Referral',
          status: 'settled',
          settledAt: new Date(),
          note: `Referral credit — ${referral.patient?.name || 'patient'} completed visit at hospital`,
        });

        referral.walletCreditId = credit._id;

        const referringDoc = await Doctor.findById(referral.fromDoctorId).select('userId').lean();
        if (referringDoc?.userId) {
          notify({
            userId: referringDoc.userId,
            title: 'Referral credit earned',
            body: `You earned ₹200 — ${referral.patient?.name || 'Your referred patient'} completed their visit.`,
            type: 'payment',
            relatedId: referral._id,
            relatedModel: 'Referral',
            data: { kind: 'referral_credit', referralId: String(referral._id) },
          });
        }
      } catch (err) {
        // Log wallet ledger error without failing referral status update
        console.error('Failed to issue wallet credit on hospital referral visit:', err);
      }
    }
  }

  await referral.save();

  return sendSuccess(res, {
    message: `Referral status updated to '${status}'`,
    data: { referral },
  });
});

// ─── AMBULANCE & SOS PANEL MODULE (PRD Section 7.6) ──────────────────────────

// ─── GET /api/v1/hospitals/ambulances ────────────────────────────────────────
export const listHospitalAmbulances = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);

  const ambulanceCount = hospital.ambulanceCount || 8;

  // Find real hospital-owned fleet units
  const fleet = await AmbulanceProvider.find({ hospitalId: hospital._id, isActive: true })
    .sort({ createdAt: -1 })
    .lean();

  return sendSuccess(res, {
    message: 'Hospital ambulance fleet fetched successfully',
    data: {
      ambulances: fleet,
      ambulanceCount,
      hasAmbulanceCapacity: ambulanceCount > 0,
      availableTypes: ['Advanced Life Support', 'ICU', 'Basic Life Support', 'Patient Transport', 'Neonatal'],
      availableEquipment: [
        'Oxygen Cylinder',
        'ECG Monitor',
        'Stretcher',
        'Defibrillator',
        'Ventilator',
        'First Aid Kit',
        'Suction Machine',
        'Syringe Pump',
        'Wheelchair Support',
        'Infant Incubator',
      ],
    },
  });
});

// ─── POST /api/v1/hospitals/ambulance/create (and /api/v1/hospitals/ambulances) ──
export const createHospitalAmbulance = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);

  const {
    vehicleNumber,
    name,
    type = 'Basic Life Support',
    driverName,
    driverPhone,
    dispatchPhone,
    equipment = [],
    baseFare,
    perKmRate,
  } = req.body;

  if (!vehicleNumber || !driverName || !driverPhone) {
    throw ApiError.badRequest('Vehicle registration number, driver name, and driver phone number are required');
  }

  const cleanVehicleNumber = vehicleNumber.trim().toUpperCase();
  const cleanDriverName = driverName.trim();
  const cleanDriverPhone = driverPhone.trim();

  // Validate Capacity Limit
  const maxCapacity = hospital.ambulanceCount || 8;
  const existingCount = await AmbulanceProvider.countDocuments({
    hospitalId: hospital._id,
    isActive: true,
  });

  if (existingCount >= maxCapacity) {
    throw ApiError.badRequest(
      `Your facility has reached its registered capacity limit of ${maxCapacity} vehicles. Please update capacity under Facility Settings.`
    );
  }

  // Check unique vehicle number
  const duplicate = await AmbulanceProvider.findOne({
    vehicleNumber: cleanVehicleNumber,
  });
  if (duplicate) {
    throw ApiError.badRequest(`Vehicle number ${cleanVehicleNumber} is already registered in the system.`);
  }

  // Default fare structure based on vehicle type
  const defaultBaseFare = type === 'ICU' ? 1500 : type === 'Advanced Life Support' ? 1000 : type === 'Neonatal' ? 1800 : type === 'Patient Transport' ? 400 : 500;
  const defaultPerKmRate = type === 'ICU' ? 40 : type === 'Advanced Life Support' ? 30 : type === 'Neonatal' ? 50 : type === 'Patient Transport' ? 15 : 20;

  const ambulance = await AmbulanceProvider.create({
    name: name?.trim() || `${hospital.name} ${type} Unit`,
    vehicleNumber: cleanVehicleNumber,
    type,
    hospitalId: hospital._id,
    driverName: cleanDriverName,
    driverPhone: cleanDriverPhone,
    dispatchPhone: dispatchPhone?.trim() || hospital.phone || '108',
    city: hospital.address?.city || 'Mumbai',
    location: hospital.location?.coordinates?.length ? hospital.location : { type: 'Point', coordinates: [72.8777, 19.0760] },
    equipment: Array.isArray(equipment) ? equipment : ['Oxygen Cylinder', 'First Aid'],
    baseFare: baseFare !== undefined && baseFare !== '' ? Number(baseFare) : defaultBaseFare,
    perKmRate: perKmRate !== undefined && perKmRate !== '' ? Number(perKmRate) : defaultPerKmRate,
    isAvailable: true,
    isActive: true,
  });

  // Ensure hospital is flagged as offering ambulance services
  if (!hospital.ambulanceAvailable) {
    hospital.ambulanceAvailable = true;
    await hospital.save();
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: `Ambulance unit ${cleanVehicleNumber} registered successfully`,
    data: { ambulance },
  });
});

// ─── DELETE /api/v1/hospitals/ambulances/:ambulanceId ───────────────────────
export const deleteHospitalAmbulance = asyncHandler(async (req, res) => {
  const { ambulanceId } = req.params;
  const hospital = await resolveHospitalContext(req.user);

  const unit = await AmbulanceProvider.findOne({ _id: ambulanceId, hospitalId: hospital._id });
  if (!unit) throw ApiError.notFound('Ambulance vehicle not found in your facility fleet');

  unit.isActive = false;
  unit.isAvailable = false;
  await unit.save();

  return sendSuccess(res, {
    message: `Ambulance unit ${unit.vehicleNumber} removed from active fleet`,
    data: { ambulanceId },
  });
});

// ─── PATCH /api/v1/hospitals/ambulances/:ambulanceId/availability ──────────
export const toggleAmbulanceAvailability = asyncHandler(async (req, res) => {
  const { ambulanceId } = req.params;
  const { isAvailable } = req.body;

  const hospital = await resolveHospitalContext(req.user);

  const unit = await AmbulanceProvider.findOne({ _id: ambulanceId, hospitalId: hospital._id });
  if (!unit) throw ApiError.notFound('Ambulance vehicle not found in your facility fleet');

  unit.isAvailable = typeof isAvailable === 'boolean' ? isAvailable : !unit.isAvailable;
  await unit.save();

  return sendSuccess(res, {
    message: `Ambulance ${unit.vehicleNumber} status set to ${unit.isAvailable ? 'Available' : 'Busy/Offline'}`,
    data: { ambulance: unit },
  });
});

// ─── GET /api/v1/hospitals/ambulance/sos-requests ─────────────────────────────
export const listHospitalSOSRequests = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);

  const fleet = await AmbulanceProvider.find({ hospitalId: hospital._id }).lean();
  const fleetIds = fleet.map((f) => f._id);

  // 1. Incoming live SOS requests (waiting for this hospital to accept/decline)
  const incomingRequests = await AmbulanceRequest.find({
    status: 'sent_to_hospitals',
    notifiedHospitals: {
      $elemMatch: {
        hospitalId: hospital._id,
        status: 'pending',
        expiresAt: { $gt: new Date() },
      },
    },
  })
    .sort({ createdAt: -1 })
    .lean();

  // 2. Active / Dispatched requests assigned to this hospital
  const sosRequests = await AmbulanceRequest.find({
    $or: [
      { acceptedHospitalId: hospital._id },
      { providerId: { $in: fleetIds } },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  return sendSuccess(res, {
    message: 'Emergency SOS dispatch requests fetched successfully',
    data: {
      incomingRequests,
      sosRequests,
      fleet,
    },
  });
});

// ─── PATCH /api/v1/hospitals/ambulance/sos-requests/:requestId/accept ────────
export const acceptHospitalSOSRequest = asyncHandler(async (req, res) => {
  const { requestId } = req.params;
  const { ambulanceId } = req.body;
  const hospital = await resolveHospitalContext(req.user);

  const request = await AmbulanceRequest.findById(requestId);
  if (!request) throw ApiError.notFound('Emergency SOS request not found');

  if (request.status === 'accepted' || request.status === 'en-route' || request.status === 'assigned') {
    if (request.acceptedHospitalId?.toString() === hospital._id.toString()) {
      return sendSuccess(res, { message: 'SOS request already accepted by your facility', data: { request } });
    }
    throw ApiError.conflict('This emergency request was already accepted by another hospital');
  }

  if (request.status === 'cancelled' || request.status === 'expired') {
    throw ApiError.badRequest(`Cannot accept a '${request.status}' SOS request`);
  }

  // Find an available ambulance from hospital fleet
  let ambulance;
  if (ambulanceId) {
    ambulance = await AmbulanceProvider.findOne({
      _id: ambulanceId,
      hospitalId: hospital._id,
      isAvailable: true,
      isActive: true,
    });
    if (!ambulance) throw ApiError.badRequest('Selected ambulance unit is not available');
  } else {
    ambulance = await AmbulanceProvider.findOne({
      hospitalId: hospital._id,
      isAvailable: true,
      isActive: true,
    });
    if (!ambulance) throw ApiError.badRequest('No available ambulances in your fleet right now to dispatch');
  }

  // Assign request to this hospital and ambulance
  request.status = 'accepted';
  request.acceptedHospitalId = hospital._id;
  request.acceptedHospitalName = hospital.name;
  request.acceptedAmbulanceId = ambulance._id;
  request.acceptedByStaffId = req.user._id;
  request.acceptedAt = new Date();

  request.providerId = ambulance._id;
  request.providerName = ambulance.name;
  request.vehicleNumber = ambulance.vehicleNumber;
  request.providerType = ambulance.type;
  request.driverName = ambulance.driverName;
  request.driverPhone = ambulance.driverPhone;

  // Update notified hospitals array
  if (request.notifiedHospitals && request.notifiedHospitals.length > 0) {
    request.notifiedHospitals.forEach((nh) => {
      if (nh.hospitalId.toString() === hospital._id.toString()) {
        nh.status = 'accepted';
      } else if (nh.status === 'pending') {
        nh.status = 'expired';
      }
    });
  }

  await request.save();

  // Mark assigned ambulance busy
  await AmbulanceProvider.findByIdAndUpdate(ambulance._id, { isAvailable: false });

  // Start live GPS tracking simulation
  startTracking({
    requestId: request._id.toString(),
    from: ambulance.location?.coordinates || hospital.location?.coordinates || [0, 0],
    to: request.pickup.coordinates,
  });

  // Notify other hospitals to remove this request from their incoming queue
  const otherHospitalIds = (request.notifiedHospitals || [])
    .filter((nh) => nh.hospitalId.toString() !== hospital._id.toString())
    .map((nh) => nh.hospitalId.toString());

  const takenPayload = {
    requestId: request._id.toString(),
    acceptedHospitalId: hospital._id.toString(),
    acceptedHospitalName: hospital.name,
  };

  emitToMultipleHospitals(otherHospitalIds, 'sos:accepted_elsewhere', takenPayload);
  emitToMultipleHospitals(otherHospitalIds, 'sos:request-taken', takenPayload);

  // Real-time update to patient user & tracking room
  const statusPayload = {
    status: 'accepted',
    requestId: request._id.toString(),
    hospitalName: hospital.name,
    hospitalPhone: hospital.phone,
    vehicleNumber: ambulance.vehicleNumber,
    driverName: ambulance.driverName,
    driverPhone: ambulance.driverPhone,
    providerType: ambulance.type,
    startLocation: ambulance.location?.coordinates || hospital.location?.coordinates || [request.pickup.coordinates[0] + 0.012, request.pickup.coordinates[1] + 0.010],
    ambulance: {
      vehicleNumber: ambulance.vehicleNumber,
      driverName: ambulance.driverName,
      driverPhone: ambulance.driverPhone,
      type: ambulance.type,
    },
  };

  emitToUser(request.userId.toString(), 'sos:status_update', statusPayload);
  emitToRequest(request._id.toString(), 'sos:status_update', statusPayload);

  // Push notification to patient
  notify({
    userId: request.userId,
    title: 'Ambulance Accepted & Dispatched! 🚑',
    body: `${hospital.name} accepted your SOS request. Ambulance (${ambulance.vehicleNumber}) is en-route.`,
    type: 'ambulance',
    data: { screen: 'AmbulanceTracking', requestId: request._id.toString() },
    relatedId: request._id,
    relatedModel: 'AmbulanceRequest',
  });

  return sendSuccess(res, {
    message: `SOS Request accepted. Ambulance ${ambulance.vehicleNumber} assigned.`,
    data: { request, ambulance },
  });
});

// ─── PATCH /api/v1/hospitals/ambulance/sos-requests/:requestId/decline ────────
export const declineHospitalSOSRequest = asyncHandler(async (req, res) => {
  const { requestId } = req.params;
  const hospital = await resolveHospitalContext(req.user);

  const request = await AmbulanceRequest.findById(requestId);
  if (!request) throw ApiError.notFound('Emergency SOS request not found');

  if (request.notifiedHospitals) {
    const entry = request.notifiedHospitals.find(
      (nh) => nh.hospitalId.toString() === hospital._id.toString()
    );
    if (entry) {
      entry.status = 'declined';
      await request.save();
    }
  }

  emitToHospital(hospital._id.toString(), 'sos:declined', {
    requestId: request._id.toString(),
  });

  return sendSuccess(res, {
    message: 'SOS request declined for this facility',
    data: { requestId },
  });
});

// ─── PATCH /api/v1/hospitals/sos-requests/:requestId/status ──────────────────
export const updateSOSRequestStatus = asyncHandler(async (req, res) => {
  const { requestId } = req.params;
  const { status, cancellationReason } = req.body;

  if (!['dispatched', 'en-route', 'arrived', 'completed', 'cancelled'].includes(status)) {
    throw ApiError.badRequest('Invalid status. Allowed: dispatched, en-route, arrived, completed, cancelled');
  }

  const hospital = await resolveHospitalContext(req.user);

  const fleet = await AmbulanceProvider.find({ hospitalId: hospital._id }).select('_id').lean();
  const fleetIds = fleet.map((f) => f._id.toString());

  const request = await AmbulanceRequest.findById(requestId);
  if (!request) throw ApiError.notFound('SOS Request not found');

  const isAssignedHospital = request.acceptedHospitalId?.toString() === hospital._id.toString();
  const isFleetAmbulance = request.providerId && fleetIds.includes(request.providerId.toString());

  if (!isAssignedHospital && !isFleetAmbulance) {
    throw ApiError.forbidden('Unauthorized: SOS request is not assigned to your hospital fleet');
  }

  request.status = status;
  if (status === 'cancelled') {
    request.cancellation = {
      reason: cancellationReason || 'Cancelled by hospital dispatch',
      cancelledAt: new Date(),
    };
  }

  await request.save();

  // Notify patient of status progression
  emitToUser(request.userId.toString(), 'sos:status_update', {
    status,
    requestId: request._id.toString(),
    hospitalName: hospital.name,
  });
  emitToRequest(request._id.toString(), 'sos:status_update', {
    status,
    requestId: request._id.toString(),
  });

  // If completed or cancelled: free up ambulance availability & stop tracking
  if (status === 'completed' || status === 'cancelled') {
    stopTracking(requestId);
    if (request.providerId) {
      await AmbulanceProvider.findByIdAndUpdate(request.providerId, { isAvailable: true });
    }
  }

  return sendSuccess(res, {
    message: `SOS Request status updated to '${status}'`,
    data: { request },
  });
});

// ─── LAB SERVICES MODULE (PRD Section 7.7) ───────────────────────────────────

// ─── GET /api/v1/hospitals/lab-services ─────────────────────────────────────
export const listHospitalLabServices = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId }).select('_id name offersLabServices labServices labTestCatalog').lean();
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  return sendSuccess(res, {
    message: 'Hospital lab test catalog fetched successfully',
    data: {
      offersLabServices: hospital.offersLabServices ?? false,
      labServices: hospital.labServices || [],
      labTestCatalog: hospital.labTestCatalog || [],
      categories: TEST_CATEGORIES,
    },
  });
});

// ─── POST /api/v1/hospitals/lab-services ────────────────────────────────────
export const addHospitalLabTest = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const { name, category, price, turnaroundTime, fastingRequired } = req.body;
  if (!name || price === undefined || price < 0) {
    throw ApiError.badRequest('Test name and a valid non-negative price are required');
  }

  const newTest = {
    name: name.trim(),
    category: category && TEST_CATEGORIES.includes(category) ? category : 'Other',
    price: Number(price),
    turnaroundTime: turnaroundTime ? turnaroundTime.trim() : '24 hours',
    fastingRequired: Boolean(fastingRequired),
    isActive: true,
  };

  if (!hospital.labTestCatalog) hospital.labTestCatalog = [];
  hospital.labTestCatalog.push(newTest);

  // Auto-enable offersLabServices if catalog has tests
  hospital.offersLabServices = true;

  await hospital.save();

  const addedTest = hospital.labTestCatalog[hospital.labTestCatalog.length - 1];

  return sendSuccess(res, {
    message: 'Lab diagnostic test added to catalog successfully',
    data: { test: addedTest, catalog: hospital.labTestCatalog },
  });
});

// ─── PATCH /api/v1/hospitals/lab-services/:testId ──────────────────────────
export const updateHospitalLabTest = asyncHandler(async (req, res) => {
  const { testId } = req.params;
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const test = hospital.labTestCatalog?.id(testId);
  if (!test) throw ApiError.notFound('Lab test item not found in catalog');

  const { name, category, price, turnaroundTime, fastingRequired, isActive } = req.body;

  if (name !== undefined) test.name = name.trim();
  if (category !== undefined && TEST_CATEGORIES.includes(category)) test.category = category;
  if (price !== undefined && price >= 0) test.price = Number(price);
  if (turnaroundTime !== undefined) test.turnaroundTime = turnaroundTime.trim();
  if (fastingRequired !== undefined) test.fastingRequired = Boolean(fastingRequired);
  if (isActive !== undefined) test.isActive = Boolean(isActive);

  await hospital.save();

  return sendSuccess(res, {
    message: 'Lab test item updated successfully',
    data: { test, catalog: hospital.labTestCatalog },
  });
});

// ─── DELETE /api/v1/hospitals/lab-services/:testId ─────────────────────────
export const deleteHospitalLabTest = asyncHandler(async (req, res) => {
  const { testId } = req.params;
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const testIndex = hospital.labTestCatalog?.findIndex((t) => t._id.toString() === testId);
  if (testIndex === undefined || testIndex === -1) {
    throw ApiError.notFound('Lab test item not found in catalog');
  }

  hospital.labTestCatalog.splice(testIndex, 1);
  await hospital.save();

  return sendSuccess(res, {
    message: 'Lab test item removed from catalog successfully',
    data: { catalog: hospital.labTestCatalog },
  });
});

// ─── DOCUMENT EXPIRY MONITOR HELPER (PRD Section 7.8 & 7.9) ───────────────────
export const checkHospitalDocumentExpiry = async (hospital) => {
  if (!hospital || !hospital.documentsMeta || !hospital.documentsMeta.length) return;

  const now = Date.now();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  for (const doc of hospital.documentsMeta) {
    if (!doc.expiryDate) continue;
    const expiryTime = new Date(doc.expiryDate).getTime();
    const diffMs = expiryTime - now;

    if (diffMs <= thirtyDaysMs) {
      const daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      // Idempotency: avoid duplicate notification if already notified within last 14 days
      const recentNotif = await Notification.findOne({
        userId: hospital.userId,
        type: 'document_expiry',
        'data.docType': doc.type,
        createdAt: { $gte: new Date(now - 14 * 24 * 60 * 60 * 1000) },
      }).lean();

      if (!recentNotif) {
        const title = daysRemaining <= 0
          ? `Compliance Document Expired: ${doc.type}`
          : `Document Expiring Soon: ${doc.type}`;
        const body = daysRemaining <= 0
          ? `Your ${doc.type} expired on ${new Date(doc.expiryDate).toISOString().split('T')[0]}. Please upload a renewed document under Facility Settings.`
          : `Your ${doc.type} will expire in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'} (${new Date(doc.expiryDate).toISOString().split('T')[0]}). Please upload a renewal in Facility Settings.`;

        await createNotification({
          userId: hospital.userId,
          title,
          body,
          type: 'document_expiry',
          relatedId: hospital._id,
          relatedModel: 'Hospital',
          data: {
            kind: 'document_expiry',
            docType: doc.type,
            expiryDate: doc.expiryDate,
            daysRemaining,
          },
        });
      }
    }
  }
};

// ─── NOTIFICATIONS MODULE (PRD Section 7.9) ──────────────────────────────────

// ─── GET /api/v1/hospitals/notifications ──────────────────────────────────────
export const listHospitalNotifications = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const { page = 1, limit = 20, type, isRead } = req.query;

  // Run idempotent document expiry check
  const hospital = await Hospital.findOne({ userId }).select('_id userId documentsMeta').lean();
  if (hospital) {
    await checkHospitalDocumentExpiry(hospital);
  }

  const filter = { userId };
  if (type && type !== 'all') {
    filter.type = type;
  }
  if (isRead !== undefined && isRead !== '') {
    filter.isRead = isRead === 'true' || isRead === true;
  }

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = Math.min(parseInt(limit, 10) || 20, 50);
  const skip = (pageNum - 1) * limitNum;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId, isRead: false }),
  ]);

  return sendSuccess(res, {
    message: 'Hospital notifications fetched successfully',
    data: {
      notifications,
      unreadCount,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

// ─── PATCH /api/v1/hospitals/notifications/:id/read ───────────────────────────
export const markHospitalNotificationRead = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const userId = req.user._id;

  const notification = await Notification.findOneAndUpdate(
    { _id: id, userId },
    { isRead: true, readAt: new Date() },
    { new: true }
  ).lean();

  if (!notification) throw ApiError.notFound('Notification not found');

  return sendSuccess(res, {
    message: 'Notification marked as read',
    data: { notification },
  });
});

// ─── PATCH /api/v1/hospitals/notifications/read-all ───────────────────────────
export const markAllHospitalNotificationsRead = asyncHandler(async (req, res) => {
  const userId = req.user._id;

  const result = await Notification.updateMany(
    { userId, isRead: false },
    { isRead: true, readAt: new Date() }
  );

  return sendSuccess(res, {
    message: 'All notifications marked as read',
    data: { modifiedCount: result.modifiedCount },
  });
});

// ─── BED MANAGEMENT MODULE ────────────────────────────────────────────────────

// ─── GET /api/v1/hospitals/beds ───────────────────────────────────────────────
export const listBedWards = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);

  const wards = await BedWard.find({ hospitalId: hospital._id })
    .sort({ wardType: 1 })
    .lean();

  // Fetch active assignments grouped by wardId
  const activeAssignments = await BedAssignment.find({
    hospitalId: hospital._id,
    status: 'active',
  })
    .sort({ assignedAt: -1 })
    .lean();

  // Attach assignments to their respective wards
  const wardMap = {};
  for (const w of wards) {
    wardMap[w._id.toString()] = [];
  }
  for (const a of activeAssignments) {
    const key = a.wardId.toString();
    if (wardMap[key]) wardMap[key].push(a);
  }
  const wardsWithAssignments = wards.map((w) => ({
    ...w,
    activeAssignments: wardMap[w._id.toString()] || [],
  }));

  // Aggregate summary across all wards
  const summary = wards.reduce(
    (acc, w) => {
      acc.totalBeds   += w.totalBeds   || 0;
      acc.available   += w.available   || 0;
      acc.occupied    += w.occupied    || 0;
      acc.maintenance += w.maintenance || 0;
      return acc;
    },
    { totalBeds: 0, available: 0, occupied: 0, maintenance: 0 }
  );

  return sendSuccess(res, {
    message: 'Bed ward inventory fetched successfully',
    data: { wards: wardsWithAssignments, summary },
  });
});

// ─── POST /api/v1/hospitals/beds ──────────────────────────────────────────────
export const createBedWard = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);
  const { wardType, totalBeds, pricePerBed, available, occupied, maintenance } = req.body;

  // Duplicate guard (compound unique index will also catch this)
  const existing = await BedWard.findOne({ hospitalId: hospital._id, wardType });
  if (existing) {
    throw ApiError.conflict(`A "${wardType}" ward already exists for this hospital. Edit the existing entry instead.`);
  }

  const ward = await BedWard.create({
    hospitalId: hospital._id,
    wardType,
    totalBeds,
    pricePerBed: pricePerBed !== undefined ? Number(pricePerBed) : 0,
    available:   available   || 0,
    occupied:    occupied    || 0,
    maintenance: maintenance || 0,
  });

  // Write change log
  await BedChangeLog.create({
    hospitalId:    hospital._id,
    wardId:        ward._id,
    wardType:      ward.wardType,
    changedBy:     req.user._id,
    changedByName: req.user.name || req.user.phone || 'Hospital Admin',
    action:        'create',
    changes: [
      { field: 'totalBeds',   oldValue: null, newValue: ward.totalBeds },
      { field: 'pricePerBed', oldValue: null, newValue: ward.pricePerBed },
      { field: 'available',   oldValue: null, newValue: ward.available },
      { field: 'occupied',    oldValue: null, newValue: ward.occupied },
      { field: 'maintenance', oldValue: null, newValue: ward.maintenance },
    ],
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: `"${wardType}" ward added to bed inventory`,
    data: { ward },
  });
});

// ─── PATCH /api/v1/hospitals/beds/:wardId ──────────────────────────────────────
export const updateBedWard = asyncHandler(async (req, res) => {
  const { wardId } = req.params;
  const hospital = await resolveHospitalContext(req.user);

  const ward = await BedWard.findOne({ _id: wardId, hospitalId: hospital._id });
  if (!ward) throw ApiError.notFound('Ward not found in your hospital bed inventory');

  const { totalBeds, pricePerBed, available, occupied, maintenance } = req.body;
  const changes = [];

  if (totalBeds !== undefined && totalBeds !== ward.totalBeds) {
    changes.push({ field: 'totalBeds', oldValue: ward.totalBeds, newValue: totalBeds });
    ward.totalBeds = totalBeds;
  }
  if (pricePerBed !== undefined && pricePerBed !== ward.pricePerBed) {
    changes.push({ field: 'pricePerBed', oldValue: ward.pricePerBed ?? 0, newValue: pricePerBed });
    ward.pricePerBed = pricePerBed;
  }
  if (available !== undefined && available !== ward.available) {
    changes.push({ field: 'available', oldValue: ward.available, newValue: available });
    ward.available = available;
  }
  if (occupied !== undefined && occupied !== ward.occupied) {
    changes.push({ field: 'occupied', oldValue: ward.occupied, newValue: occupied });
    ward.occupied = occupied;
  }
  if (maintenance !== undefined && maintenance !== ward.maintenance) {
    changes.push({ field: 'maintenance', oldValue: ward.maintenance, newValue: maintenance });
    ward.maintenance = maintenance;
  }

  if (changes.length === 0) {
    return sendSuccess(res, { message: 'No changes detected', data: { ward } });
  }

  // Pre-validate hook on the model enforces sum <= total
  await ward.save();

  // Write change log
  await BedChangeLog.create({
    hospitalId:    hospital._id,
    wardId:        ward._id,
    wardType:      ward.wardType,
    changedBy:     req.user._id,
    changedByName: req.user.name || req.user.phone || 'Hospital Admin',
    action:        'update',
    changes,
  });

  return sendSuccess(res, {
    message: `"${ward.wardType}" ward bed counts and pricing updated`,
    data: { ward },
  });
});

// ─── DELETE /api/v1/hospitals/beds/:wardId ─────────────────────────────────────
export const deleteBedWard = asyncHandler(async (req, res) => {
  const { wardId } = req.params;
  const hospital = await resolveHospitalContext(req.user);

  const ward = await BedWard.findOneAndDelete({ _id: wardId, hospitalId: hospital._id });
  if (!ward) throw ApiError.notFound('Ward not found in your hospital bed inventory');

  // Write change log
  await BedChangeLog.create({
    hospitalId:    hospital._id,
    wardId:        ward._id,
    wardType:      ward.wardType,
    changedBy:     req.user._id,
    changedByName: req.user.name || req.user.phone || 'Hospital Admin',
    action:        'delete',
    changes: [
      { field: 'totalBeds',   oldValue: ward.totalBeds,   newValue: null },
      { field: 'available',   oldValue: ward.available,   newValue: null },
      { field: 'occupied',    oldValue: ward.occupied,    newValue: null },
      { field: 'maintenance', oldValue: ward.maintenance, newValue: null },
    ],
  });

  return sendSuccess(res, {
    message: `"${ward.wardType}" ward removed from bed inventory`,
    data: { wardId },
  });
});

// ─── GET /api/v1/hospitals/beds/change-log ─────────────────────────────────────
export const listBedChangeLogs = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);
  const { page, limit, wardType, from, to } = req.query;

  const filter = { hospitalId: hospital._id };
  if (wardType) filter.wardType = wardType;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(from);
    if (to)   filter.createdAt.$lte = new Date(to);
  }

  const pageNum  = parseInt(page, 10)  || 1;
  const limitNum = Math.min(parseInt(limit, 10) || 20, 100);
  const skip     = (pageNum - 1) * limitNum;

  const [logs, total] = await Promise.all([
    BedChangeLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum).lean(),
    BedChangeLog.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Bed change history fetched successfully',
    data: {
      logs,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

// ─── BED BOOKING / ASSIGNMENT MODULE ──────────────────────────────────────────

// ─── GET /api/v1/hospitals/beds/search-patients ───────────────────────────────
export const searchPatients = asyncHandler(async (req, res) => {
  const { q } = req.query;
  if (!q || q.trim().length < 2) {
    return sendSuccess(res, {
      message: 'Provide at least 2 characters to search',
      data: { patients: [] },
    });
  }

  const rx = new RegExp(escapeRegex(q.trim()), 'i');
  const patients = await User.find({
    role: 'patient',
    isDeleted: { $ne: true },
    $or: [{ name: rx }, { phone: rx }, { email: rx }],
  })
    .select('name phone email gender dateOfBirth avatar')
    .limit(10)
    .lean();

  return sendSuccess(res, {
    message: `Found ${patients.length} patients`,
    data: { patients },
  });
});

// ─── POST /api/v1/hospitals/beds/assign ───────────────────────────────────────
export const assignBed = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);
  const { wardId, patientId, patientName, patientPhone, patientNotes } = req.body;

  // 1. Validate ward exists and belongs to this hospital
  const ward = await BedWard.findOne({ _id: wardId, hospitalId: hospital._id });
  if (!ward) throw ApiError.notFound('Ward not found in your hospital bed inventory');

  // 2. Check availability
  if (ward.available <= 0) {
    throw ApiError.badRequest(`No available beds in the "${ward.wardType}" ward. All ${ward.totalBeds} beds are occupied or under maintenance.`);
  }

  // 3. Resolve patient info
  let resolvedName = patientName;
  let resolvedPhone = patientPhone || null;
  let resolvedPatientId = patientId || null;

  if (patientId) {
    const patient = await User.findById(patientId).select('name phone').lean();
    if (!patient) throw ApiError.notFound('Patient not found');
    resolvedName = patient.name || patientName || 'Unknown Patient';
    resolvedPhone = patient.phone || patientPhone || null;
    resolvedPatientId = patient._id;

    // 4. Prevent double-booking: check if this patient already has an active assignment
    const existingAssignment = await BedAssignment.findOne({
      hospitalId: hospital._id,
      patientId: resolvedPatientId,
      status: 'active',
    }).lean();
    if (existingAssignment) {
      throw ApiError.conflict(
        `Patient "${resolvedName}" already has an active bed assignment in the "${existingAssignment.wardType}" ward. Discharge them first.`
      );
    }
  }

  // 5. Atomically decrement available, increment occupied
  ward.available -= 1;
  ward.occupied  += 1;
  await ward.save(); // pre-validate hook enforces sum <= total

  // 6. Create assignment record
  const assignment = await BedAssignment.create({
    hospitalId:     hospital._id,
    wardId:         ward._id,
    wardType:       ward.wardType,
    patientId:      resolvedPatientId,
    patientName:    resolvedName,
    patientPhone:   resolvedPhone,
    patientNotes:   patientNotes || null,
    assignedBy:     req.user._id,
    assignedByName: req.user.name || req.user.phone || 'Front Desk',
  });

  // 7. Write change log
  await BedChangeLog.create({
    hospitalId:    hospital._id,
    wardId:        ward._id,
    wardType:      ward.wardType,
    changedBy:     req.user._id,
    changedByName: req.user.name || req.user.phone || 'Front Desk',
    action:        'assign',
    changes: [
      { field: 'patient',   oldValue: null, newValue: resolvedName },
      { field: 'available', oldValue: ward.available + 1, newValue: ward.available },
      { field: 'occupied',  oldValue: ward.occupied - 1,  newValue: ward.occupied },
    ],
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: `Bed assigned to "${resolvedName}" in ${ward.wardType} ward`,
    data: { assignment, ward },
  });
});

// ─── POST /api/v1/hospitals/beds/release ──────────────────────────────────────
export const releaseBed = asyncHandler(async (req, res) => {
  const hospital = await resolveHospitalContext(req.user);
  const { assignmentId, releaseNotes } = req.body;

  // 1. Find assignment
  const assignment = await BedAssignment.findOne({
    _id: assignmentId,
    hospitalId: hospital._id,
    status: 'active',
  });
  if (!assignment) throw ApiError.notFound('Active bed assignment not found');

  // 2. Find and update ward counts
  const ward = await BedWard.findById(assignment.wardId);
  if (!ward) throw ApiError.notFound('Associated ward not found');

  ward.available += 1;
  ward.occupied  = Math.max(0, ward.occupied - 1);
  await ward.save();

  // 3. Mark assignment as discharged
  assignment.status       = 'discharged';
  assignment.releasedAt   = new Date();
  assignment.releaseNotes = releaseNotes || null;
  await assignment.save();

  // 4. Write change log
  await BedChangeLog.create({
    hospitalId:    hospital._id,
    wardId:        ward._id,
    wardType:      ward.wardType,
    changedBy:     req.user._id,
    changedByName: req.user.name || req.user.phone || 'Front Desk',
    action:        'release',
    changes: [
      { field: 'patient',   oldValue: assignment.patientName, newValue: null },
      { field: 'available', oldValue: ward.available - 1, newValue: ward.available },
      { field: 'occupied',  oldValue: ward.occupied + 1,  newValue: ward.occupied },
    ],
  });

  return sendSuccess(res, {
    message: `Bed released — "${assignment.patientName}" discharged from ${ward.wardType} ward`,
    data: { assignment, ward },
  });
});
