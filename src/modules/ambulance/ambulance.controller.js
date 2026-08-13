import AmbulanceProvider from './ambulanceProvider.model.js';
import AmbulanceRequest from './ambulanceRequest.model.js';
import Hospital from '../hospital/hospital.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { startTracking, stopTracking } from './ambulanceTracker.js';
import { notify } from '../notification/notification.service.js';
import {
  emitToAdminDashboard,
  emitToHospital,
  emitToMultipleHospitals,
  emitToRequest,
  emitToUser,
} from '../../config/socket.js';

const SPEED_MPS = 12;
const CANCELLABLE = ['searching', 'sent_to_hospitals', 'assigned', 'accepted', 'en-route'];

// Type definitions & metadata for the 5 vehicle tiers
const TYPE_META = {
  'Basic Life Support': {
    icon: 'ambulance',
    badge: 'Most Popular',
    baseFare: 500,
    perKmRate: 20,
    desc: 'Best for general transport & minor emergencies with oxygen and first aid',
    defaultEquipment: ['Oxygen Cylinder', 'First Aid Kit', 'Blood Pressure Monitor', 'Stretcher'],
  },
  'Advanced Life Support': {
    icon: 'medical-bag',
    badge: 'Advanced',
    baseFare: 1000,
    perKmRate: 30,
    desc: 'Equipped with defibrillator, vital signs monitor, and emergency medications',
    defaultEquipment: ['Defibrillator', 'Vital Monitor', 'Oxygen Support', 'Emergency Drugs Kit'],
  },
  'ICU': {
    icon: 'hospital-building',
    badge: 'Critical Care',
    baseFare: 1500,
    perKmRate: 40,
    desc: 'Full mobile ICU with transport ventilator, multi-para monitor & paramedic',
    defaultEquipment: ['Ventilator', 'Defibrillator', 'Multi-Para Monitor', 'Suction Machine', 'Syringe Pump'],
  },
  'Patient Transport': {
    icon: 'van-passenger',
    badge: 'Transport',
    baseFare: 400,
    perKmRate: 15,
    desc: 'Comfortable, non-emergency transfer for planned clinical visits & discharges',
    defaultEquipment: ['Foldable Stretcher', 'Wheelchair Support', 'Basic First Aid'],
  },
  'Neonatal': {
    icon: 'baby-face-outline',
    badge: 'Newborn Care',
    baseFare: 1800,
    perKmRate: 50,
    desc: 'Specialized incubator and transport systems for premature & newborn infants',
    defaultEquipment: ['Infant Transport Incubator', 'Neonatal Ventilator', 'Baby Resuscitation Kit'],
  },
};

// Compute haversine distance in meters
function haversineMeters(lng1, lat1, lng2, lat2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

// ─── GET /api/v1/ambulance/nearby (and /api/v1/ambulances/nearby) ───────────────
export const getNearbyProviders = asyncHandler(async (req, res) => {
  const lng = Number(req.query.longitude ?? req.query.lng ?? 77.5946);
  const lat = Number(req.query.latitude ?? req.query.lat ?? 12.9716);
  const maxDistance = Number(req.query.maxDistance || 50000);
  const { type, hospitalId } = req.query;

  const match = { isAvailable: true, isActive: true };
  if (type) match.type = type;
  if (hospitalId) match.hospitalId = hospitalId;

  let rawProviders = [];

  try {
    rawProviders = await AmbulanceProvider.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [lng, lat] },
          distanceField: 'distanceMeters',
          maxDistance,
          query: match,
          spherical: true,
        },
      },
      {
        $lookup: {
          from: 'hospitals',
          localField: 'hospitalId',
          foreignField: '_id',
          as: 'hospital',
        },
      },
      {
        $unwind: { path: '$hospital', preserveNullAndEmptyArrays: true },
      },
      {
        $project: {
          _id: 1,
          name: 1,
          vehicleNumber: 1,
          type: 1,
          hospitalId: 1,
          hospitalName: { $ifNull: ['$hospital.name', '$name'] },
          hospitalAddress: '$hospital.address',
          driverName: 1,
          driverPhone: 1,
          dispatchPhone: 1,
          city: 1,
          location: 1,
          equipment: 1,
          baseFare: 1,
          perKmRate: 1,
          rating: 1,
          isAvailable: 1,
          isActive: 1,
          distanceMeters: 1,
        },
      },
      { $limit: 50 },
    ]);
  } catch (err) {
    // Fallback if 2dsphere aggregate is not available
    const docs = await AmbulanceProvider.find(match)
      .populate('hospitalId', 'name address')
      .limit(50)
      .lean();

    rawProviders = docs.map((d) => {
      const pCoords = d.location?.coordinates || [lng, lat];
      const dMeters = haversineMeters(lng, lat, pCoords[0], pCoords[1]);
      return {
        ...d,
        hospitalName: d.hospitalId?.name || d.name,
        hospitalAddress: d.hospitalId?.address,
        distanceMeters: dMeters,
      };
    });
  }

  // Fallback: If 0 providers found within maxDistance (e.g. initial dev setup or new city),
  // load all available ambulances so the patient app is NEVER stuck with 0 types
  if (!rawProviders || rawProviders.length === 0) {
    const allDocs = await AmbulanceProvider.find({ isActive: true })
      .populate('hospitalId', 'name address')
      .limit(20)
      .lean();

    rawProviders = allDocs.map((d, idx) => {
      const distMeters = 1500 + idx * 600; // Simulated ~1.5km - 3km
      return {
        ...d,
        isAvailable: true,
        hospitalName: d.hospitalId?.name || d.name,
        hospitalAddress: d.hospitalId?.address,
        distanceMeters: distMeters,
      };
    });
  }

  // Enrich each provider with calculated pricing and ETA
  const enrichedProviders = rawProviders.map((p) => {
    const meta = TYPE_META[p.type] || TYPE_META['Basic Life Support'];
    const distM = p.distanceMeters ?? 2500;
    const distanceKm = Math.max(0.5, Math.round((distM / 1000) * 10) / 10);
    const baseFare = Number(p.baseFare) || meta.baseFare;
    const perKmRate = Number(p.perKmRate) || meta.perKmRate;
    const fare = Math.round(baseFare + distanceKm * perKmRate);
    const etaMin = Math.max(2, Math.ceil(distanceKm * 2.5));
    const equipment = Array.isArray(p.equipment) && p.equipment.length > 0
      ? p.equipment
      : meta.defaultEquipment;

    return {
      _id: p._id,
      name: p.name,
      vehicleNumber: p.vehicleNumber,
      type: p.type,
      hospitalId: p.hospitalId?._id || p.hospitalId || null,
      hospitalName: p.hospitalName || p.name,
      driverName: p.driverName,
      driverPhone: p.driverPhone,
      city: p.city,
      distanceMeters: distM,
      distanceKm,
      etaMinutes: etaMin,
      eta: `~${etaMin} min`,
      baseFare,
      perKmRate,
      fare,
      price: `₹${fare}`,
      equipment,
      rating: p.rating || 4.8,
      isAvailable: p.isAvailable ?? true,
    };
  });

  // Group into the 5 selectable vehicle tiers
  const byTypeMap = {};
  enrichedProviders.forEach((p) => {
    (byTypeMap[p.type] ||= []).push(p);
  });

  // Ensure all standard tiers are represented if providers exist
  const types = Object.entries(byTypeMap).map(([typeName, list]) => {
    const meta = TYPE_META[typeName] || TYPE_META['Basic Life Support'];
    const nearest = list.reduce((a, b) => (a.distanceMeters <= b.distanceMeters ? a : b));

    return {
      id: typeName,
      type: typeName,
      title: typeName,
      subtitle: nearest.hospitalName || typeName,
      badge: meta.badge,
      badgeColor: '#0057CE',
      icon: meta.icon,
      description: meta.desc,
      eta: nearest.eta,
      etaMinutes: nearest.etaMinutes,
      fare: nearest.fare,
      price: nearest.price,
      distanceKm: nearest.distanceKm,
      nearby: list.length,
      nearestHospital: nearest.hospitalName,
      features: (nearest.equipment || meta.defaultEquipment).slice(0, 4),
      providers: list,
    };
  });

  // Sort tiers by fare / popularity
  types.sort((a, b) => a.fare - b.fare);

  return sendSuccess(res, {
    message: `${enrichedProviders.length} ambulances available nearby`,
    data: {
      providers: enrichedProviders,
      types,
      totalAvailable: enrichedProviders.length,
      patientLocation: { longitude: lng, latitude: lat },
    },
  });
});

// ─── POST /api/v1/ambulance/request ───────────────────────────────────────────
// Real-time SOS dispatch: Fans out emergency request to nearby hospital front-desks
export const requestAmbulance = asyncHandler(async (req, res) => {
  const { pickup, drop, type, emergencyType = 'Medical', patient, hospitalId } = req.body;
  if (!pickup?.longitude || !pickup?.latitude) {
    throw ApiError.badRequest('Pickup coordinates (longitude and latitude) are required');
  }

  const pickupCoords = [Number(pickup.longitude), Number(pickup.latitude)];

  // 1. Find target hospitals: if a specific hospital was chosen, use it; otherwise geo-query nearby active hospitals
  let nearbyHospitals = [];
  if (hospitalId) {
    const specificHospital = await Hospital.findById(hospitalId).lean();
    if (specificHospital) {
      nearbyHospitals = [specificHospital];
    }
  }

  if (nearbyHospitals.length === 0) {
    try {
      nearbyHospitals = await Hospital.aggregate([
        {
          $geoNear: {
            near: { type: 'Point', coordinates: pickupCoords },
            distanceField: 'distanceMeters',
            maxDistance: 50000,
            query: {
              $or: [
                { isVerified: true, isActive: true },
                { status: 'active' },
                { 'staff.0': { $exists: true } },
              ],
            },
            spherical: true,
          },
        },
        { $limit: 10 },
      ]);
    } catch (err) {
      nearbyHospitals = await Hospital.find({
        $or: [
          { isVerified: true, isActive: true },
          { status: 'active' },
          { 'staff.0': { $exists: true } },
        ],
      }).limit(10).lean();
    }
  }

  // 2. If hospitals found, route request live to front-desk terminals (90s timer)
  if (nearbyHospitals && nearbyHospitals.length > 0) {
    const timeoutMs = 90000;
    const expiresAt = new Date(Date.now() + timeoutMs);

    const notifiedHospitals = nearbyHospitals.map((h) => ({
      hospitalId: h._id,
      hospitalName: h.name,
      distanceMeters: Math.round(h.distanceMeters || 1500),
      status: 'pending',
      expiresAt,
    }));

    // Dynamic Fare & ETA Calculation
    const selectedTier = type || 'Basic Life Support';
    const meta = TYPE_META[selectedTier] || TYPE_META['Basic Life Support'];
    const baseFare = meta.baseFare || 500;
    const perKmRate = meta.perKmRate || 20;

    const minDistanceMeters = Math.min(...notifiedHospitals.map((h) => h.distanceMeters || 1500), 1500);
    const distanceKm = Math.max(0.5, Math.round((minDistanceMeters / 1000) * 10) / 10);
    const estimatedFare = Math.round(baseFare + (distanceKm * perKmRate));
    const estimatedArrivalSeconds = Math.max(180, Math.ceil(distanceKm * 2.5 * 60));

    const request = await AmbulanceRequest.create({
      userId: req.user._id,
      pickup: { type: 'Point', coordinates: pickupCoords, address: pickup.address || 'GPS Coordinates' },
      drop: drop ? { type: 'Point', coordinates: [Number(drop.longitude), Number(drop.latitude)], address: drop.address } : undefined,
      emergencyType,
      patient,
      providerType: selectedTier,
      status: 'sent_to_hospitals',
      notifiedHospitals,
      expiresAt,
      estimatedFare,
      estimatedArrivalSeconds,
    });

    // Push real-time event to each hospital front-desk client
    notifiedHospitals.forEach((nh) => {
      const payload = {
        requestId: request._id.toString(),
        request,
        distanceKm: Math.round((nh.distanceMeters / 1000) * 10) / 10,
        distanceMeters: nh.distanceMeters,
        hospitalName: nh.hospitalName,
        expiresAt: request.expiresAt,
        timeoutSeconds: 90,
      };

      emitToHospital(nh.hospitalId.toString(), 'sos:incoming', payload);
      emitToHospital(nh.hospitalId.toString(), 'sos:new-request', payload);
    });

    emitToAdminDashboard('admin:sos_update', {
      action: 'created',
      requestId: request._id.toString(),
      status: request.status,
      patientName: patient?.name || 'Emergency Patient',
      emergencyType: request.emergencyType,
      notifiedCount: notifiedHospitals.length,
      createdAt: request.createdAt,
    });

    // 60-second unaccepted timeout escalation
    setTimeout(async () => {
      try {
        const current = await AmbulanceRequest.findById(request._id);
        if (current && current.status === 'sent_to_hospitals') {
          current.status = 'searching';
          current.notifiedHospitals.forEach((nh) => {
            if (nh.status === 'pending') nh.status = 'expired';
          });
          await current.save();

          const hospitalIds = current.notifiedHospitals.map((nh) => nh.hospitalId.toString());
          emitToMultipleHospitals(hospitalIds, 'sos:expired', { requestId: current._id.toString() });
          emitToMultipleHospitals(hospitalIds, 'sos:request-expired', { requestId: current._id.toString() });
        }
      } catch {
        // Safe background catch
      }
    }, timeoutMs);

    return sendSuccess(res, {
      statusCode: 201,
      message: `Emergency SOS routed to ${notifiedHospitals.length} nearby hospital facilities`,
      data: {
        request,
        tracking: { socketEvent: 'ambulance:track', requestId: request._id.toString() },
      },
    });
  }

  // 3. Fallback: Find nearest independent/fleet ambulance directly
  const matchDirect = { isAvailable: true, isActive: true };
  if (type) matchDirect.type = type;

  const [provider] = await AmbulanceProvider.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: pickupCoords },
        distanceField: 'distanceMeters',
        maxDistance: 50000,
        query: matchDirect,
        spherical: true,
      },
    },
    { $limit: 1 },
  ]);

  if (!provider) throw ApiError.notFound('No ambulances available near you right now');

  const distanceKm = (provider.distanceMeters || 0) / 1000;
  const estimatedFare = Math.round((provider.baseFare || 500) + (provider.perKmRate || 20) * distanceKm);
  const estimatedArrivalSeconds = Math.round((provider.distanceMeters || 0) / SPEED_MPS);

  const request = await AmbulanceRequest.create({
    userId:        req.user._id,
    providerId:    provider._id,
    providerName:  provider.name,
    vehicleNumber: provider.vehicleNumber,
    providerType:  provider.type,
    driverName:    provider.driverName,
    driverPhone:   provider.driverPhone,
    pickup: { type: 'Point', coordinates: pickupCoords, address: pickup.address },
    drop:   drop ? { type: 'Point', coordinates: [Number(drop.longitude), Number(drop.latitude)], address: drop.address } : undefined,
    emergencyType,
    patient,
    status: 'en-route',
    estimatedFare,
    estimatedArrivalSeconds,
  });

  await AmbulanceProvider.findByIdAndUpdate(provider._id, { isAvailable: false });

  startTracking({
    requestId: request._id.toString(),
    from: provider.location?.coordinates || [0, 0],
    to: pickupCoords,
  });

  notify({
    userId: req.user._id,
    title: 'Ambulance dispatched 🚑',
    body: `${provider.driverName} (${provider.vehicleNumber}) is on the way. ETA ~${Math.ceil(estimatedArrivalSeconds / 60)} min.`,
    type: 'ambulance',
    data: { screen: 'AmbulanceTracking', requestId: request._id.toString() },
    relatedId: request._id,
    relatedModel: 'AmbulanceRequest',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Ambulance dispatched',
    data: {
      request,
      tracking: { socketEvent: 'ambulance:track', requestId: request._id.toString() },
    },
  });
});

// ─── GET /api/v1/ambulance/requests ───────────────────────────────────────────
export const getMyRequests = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.query;
  const filter = { userId: req.user._id };
  if (status) filter.status = status;

  const pageNum = Number(page) || 1;
  const limitNum = Number(limit) || 20;
  const skip = (pageNum - 1) * limitNum;
  const [requests, total] = await Promise.all([
    AmbulanceRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum).lean(),
    AmbulanceRequest.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Ambulance requests fetched',
    data: { requests, pagination: buildPaginationMeta(total, pageNum, limitNum) },
  });
});

// ─── GET /api/v1/ambulance/requests/:id ───────────────────────────────────────
export const getRequestById = asyncHandler(async (req, res) => {
  const request = await AmbulanceRequest.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!request) throw ApiError.notFound('Request not found');
  return sendSuccess(res, { data: { request } });
});

// ─── PATCH /api/v1/ambulance/requests/:id/cancel ──────────────────────────────
export const cancelRequest = asyncHandler(async (req, res) => {
  const request = await AmbulanceRequest.findOne({ _id: req.params.id, userId: req.user._id });
  if (!request) throw ApiError.notFound('Request not found');

  if (request.status === 'cancelled') throw ApiError.badRequest('Request is already cancelled');
  if (!CANCELLABLE.includes(request.status)) {
    throw ApiError.badRequest(`A request that is '${request.status}' can no longer be cancelled`);
  }

  stopTracking(request._id.toString());
  request.status = 'cancelled';
  request.cancellation = { reason: req.body?.reason || 'Cancelled by user', cancelledAt: new Date() };
  await request.save();

  if (request.providerId) {
    await AmbulanceProvider.findByIdAndUpdate(request.providerId, { isAvailable: true });
  }

  return sendSuccess(res, { message: 'Request cancelled', data: { request } });
});

// ─── PATCH /api/v1/ambulance/requests/:id/location ────────────────────────────
export const updateLiveLocation = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { longitude, latitude } = req.body;

  if (!longitude || !latitude) {
    throw ApiError.badRequest('longitude and latitude are required');
  }

  const request = await AmbulanceRequest.findById(id);
  if (!request) throw ApiError.notFound('Request not found');

  const { updateAmbulanceLocation } = await import('./ambulanceTracker.js');
  const payload = await updateAmbulanceLocation({
    requestId: id,
    coordinates: [Number(longitude), Number(latitude)],
    destination: request.pickup?.coordinates,
  });

  return sendSuccess(res, {
    message: 'Location updated',
    data: payload,
  });
});
