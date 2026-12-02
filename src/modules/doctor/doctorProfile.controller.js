import Doctor from './doctor.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import logger from '../../utils/logger.js';

// Fields the owner may edit from the profile screen. Anything not listed here
// (verification flags, vault, bank, reviews, slots, userId…) is never writable
// via this route.
const SIMPLE_FIELDS = [
  'name', 'gender', 'dateOfBirth', 'specialization', 'experience',
  'about', 'clinicName', 'issuingCouncil', 'phone', 'profilePhoto',
  'acceptsCashOnClinic',
];

// Coerce a possibly-legacy qualification entry (string OR object) to structured.
const normalizeQualifications = (list) =>
  (Array.isArray(list) ? list : [])
    .map((q) => (typeof q === 'string' ? { degree: q } : q))
    .filter((q) => q && q.degree && String(q.degree).trim())
    .map((q) => ({
      degree: String(q.degree).trim(),
      institution: q.institution ? String(q.institution).trim() : null,
      year: q.year ? Number(q.year) : null,
    }));

// PATCH /api/v1/doctors/me — update the caller's own doctor profile.
export const updateMyDoctor = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id });
  if (!doctor) throw ApiError.notFound('Doctor profile not found');

  const body = req.body || {};

  // Registration number is a verified field: if it actually changes, the
  // profile drops back to 'pending' re-verification (never silently accepted).
  let reverificationTriggered = false;
  if (
    typeof body.medicalRegistrationNumber === 'string' &&
    body.medicalRegistrationNumber.trim() &&
    body.medicalRegistrationNumber.trim() !== doctor.medicalRegistrationNumber
  ) {
    const clash = await Doctor.exists({
      medicalRegistrationNumber: body.medicalRegistrationNumber.trim(),
      _id: { $ne: doctor._id },
    });
    if (clash) throw ApiError.conflict('This medical registration number is already registered');

    doctor.medicalRegistrationNumber = body.medicalRegistrationNumber.trim();
    doctor.verificationStatus = 'pending';
    doctor.isVerified = false;
    doctor.verifiedAt = null;
    doctor.rejectionReason = null;
    reverificationTriggered = true;
  }

  for (const key of SIMPLE_FIELDS) {
    if (body[key] !== undefined) doctor[key] = body[key];
  }

  if (body.registrationDocument !== undefined) {
    doctor.registrationDocument = body.registrationDocument;
  }
  if (body.idProofUrl !== undefined) {
    doctor.idProofUrl = body.idProofUrl;
  }

  // Auto-verify if all required documents are now present on a pending doctor profile
  if (doctor.verificationStatus === 'pending' && doctor.registrationDocument && doctor.idProofUrl) {
    doctor.verificationStatus = 'verified';
    doctor.verifiedAt = new Date();
  }

  if (body.qualifications !== undefined) {
    doctor.qualifications = normalizeQualifications(body.qualifications);
  }
  if (Array.isArray(body.languages)) {
    doctor.languages = body.languages.map((l) => String(l).trim()).filter(Boolean);
  }
  if (body.clinicAddress !== undefined) {
    doctor.clinicAddress = { ...doctor.clinicAddress?.toObject?.() ?? doctor.clinicAddress, ...body.clinicAddress };
  }
  if (body.location && Number.isFinite(body.location.lat) && Number.isFinite(body.location.lng)) {
    doctor.location = { type: 'Point', coordinates: [body.location.lng, body.location.lat] };
  }
  if (body.fees && typeof body.fees === 'object') {
    doctor.fees = {
      clinic: body.fees.clinic ?? doctor.fees?.clinic ?? 0,
      video: body.fees.video ?? doctor.fees?.video ?? 0,
      emergency: body.fees.emergency ?? doctor.fees?.emergency ?? 0,
    };
  }

  await doctor.save();
  logger.info(`Doctor profile updated: ${doctor._id}${reverificationTriggered ? ' (re-verification triggered)' : ''}`);

  const clean = doctor.toObject();
  delete clean.bankDetails; delete clean.razorpayAccountId; delete clean.fcmToken; delete clean.__v;

  return sendSuccess(res, {
    message: reverificationTriggered
      ? 'Profile saved — your registration number changed, so your profile is pending re-verification.'
      : 'Profile updated',
    data: { doctor: clean, reverificationTriggered },
  });
});

// ─── DOCTOR HOSPITAL AFFILIATIONS (PRD Section 7.3) ──────────────────────────

import Hospital from '../hospital/hospital.model.js';
import HospitalDoctorInvite from '../hospital/hospitalDoctorInvite.model.js';
import { notify } from '../notification/notification.service.js';

// GET /api/v1/doctors/affiliations — fetch pending and active hospital affiliations
export const getDoctorAffiliations = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id }).select('_id name hospitalAffiliations').lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');

  const affiliations = doctor.hospitalAffiliations || [];
  const hospitalIds = affiliations.map((a) => a.hospitalId);

  const hospitals = await Hospital.find({ _id: { $in: hospitalIds } })
    .select('name type address phone logo specialties emergencyAvailable bedCount')
    .lean();

  const hospitalMap = new Map(hospitals.map((h) => [h._id.toString(), h]));

  const formatted = affiliations.map((a) => ({
    _id: a._id,
    hospitalId: a.hospitalId,
    hospital: hospitalMap.get(a.hospitalId.toString()) || { name: 'Hospital Facility', type: 'General' },
    status: a.status || 'active',
    addedAt: a.addedAt,
  }));

  return sendSuccess(res, {
    message: 'Doctor hospital affiliations fetched successfully',
    data: { affiliations: formatted },
  });
});

// POST /api/v1/doctors/affiliations/:hospitalId/accept — Flow A: accept a pending affiliation invite
export const acceptHospitalAffiliation = asyncHandler(async (req, res) => {
  const { hospitalId } = req.params;
  const doctor = await Doctor.findOne({ userId: req.user._id });
  if (!doctor) throw ApiError.notFound('Doctor profile not found');

  const hospital = await Hospital.findById(hospitalId);
  if (!hospital) throw ApiError.notFound('Hospital not found');

  if (!doctor.hospitalAffiliations) doctor.hospitalAffiliations = [];

  let aff = doctor.hospitalAffiliations.find(
    (a) => a.hospitalId.toString() === hospital._id.toString()
  );

  if (aff) {
    aff.status = 'active';
  } else {
    aff = {
      hospitalId: hospital._id,
      status: 'active',
      addedAt: new Date(),
    };
    doctor.hospitalAffiliations.push(aff);
  }

  await doctor.save();

  // Ensure doctor is linked in hospital's linkedDoctors
  if (!hospital.linkedDoctors) hospital.linkedDoctors = [];
  if (!hospital.linkedDoctors.some((id) => id.toString() === doctor._id.toString())) {
    hospital.linkedDoctors.push(doctor._id);
    await hospital.save();
  }

  // Consume any corresponding invite token so Flow B cannot reuse it
  await HospitalDoctorInvite.updateMany(
    { hospitalId: hospital._id, $or: [{ phone: doctor.phone }, ...(doctor.email ? [{ email: doctor.email }] : [])], status: 'pending' },
    { status: 'accepted' }
  );

  // Real-time alert to hospital admin
  if (hospital.userId) {
    notify({
      userId: hospital.userId,
      title: 'Doctor Accepted Affiliation',
      body: `Dr. ${doctor.name} accepted your hospital affiliation invite.`,
      type: 'ops_message',
      relatedId: doctor._id,
      relatedModel: 'Doctor',
      data: { kind: 'affiliation_accepted', doctorId: String(doctor._id) },
    });
  }

  return sendSuccess(res, {
    message: `Hospital affiliation with ${hospital.name} accepted successfully`,
    data: { hospitalId: hospital._id, status: 'active' },
  });
});

// POST /api/v1/doctors/affiliations/:hospitalId/reject — Flow A: decline an affiliation invite
export const rejectHospitalAffiliation = asyncHandler(async (req, res) => {
  const { hospitalId } = req.params;
  const doctor = await Doctor.findOne({ userId: req.user._id });
  if (!doctor) throw ApiError.notFound('Doctor profile not found');

  const hospital = await Hospital.findById(hospitalId);

  if (doctor.hospitalAffiliations) {
    const aff = doctor.hospitalAffiliations.find(
      (a) => a.hospitalId.toString() === hospitalId.toString()
    );
    if (aff) {
      aff.status = 'inactive';
      await doctor.save();
    }
  }

  if (hospital && hospital.linkedDoctors) {
    hospital.linkedDoctors = hospital.linkedDoctors.filter(
      (id) => id.toString() !== doctor._id.toString()
    );
    await hospital.save();
  }

  // Mark invite cancelled
  await HospitalDoctorInvite.updateMany(
    { hospitalId, $or: [{ phone: doctor.phone }, ...(doctor.email ? [{ email: doctor.email }] : [])] },
    { status: 'cancelled' }
  );

  return sendSuccess(res, {
    message: 'Hospital affiliation invitation declined',
    data: { hospitalId, status: 'inactive' },
  });
});

// POST /api/v1/doctors/affiliations/redeem — Flow B: redeem an inviteToken / inviteCode
export const redeemHospitalAffiliationToken = asyncHandler(async (req, res) => {
  const { token, inviteCode } = req.body || {};
  const rawToken = token || inviteCode;

  if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
    throw ApiError.badRequest('Invite token is required.');
  }

  const cleanToken = rawToken.trim();
  const invite = await HospitalDoctorInvite.findOne({
    inviteCode: new RegExp(`^${cleanToken}$`, 'i'),
  });

  if (!invite) {
    throw ApiError.notFound('Invalid invite token. Please verify the code and try again.');
  }

  if (invite.status === 'accepted') {
    throw ApiError.badRequest('This invite token has already been redeemed.');
  }

  if (invite.status === 'cancelled') {
    throw ApiError.badRequest('This invite token is no longer valid or was cancelled.');
  }

  const hospital = await Hospital.findById(invite.hospitalId);
  if (!hospital) {
    throw ApiError.notFound('Affiliated hospital profile not found.');
  }

  const doctor = await Doctor.findOne({ userId: req.user._id });
  if (!doctor) {
    throw ApiError.notFound('Doctor profile not found.');
  }

  if (!doctor.hospitalAffiliations) doctor.hospitalAffiliations = [];

  let aff = doctor.hospitalAffiliations.find(
    (a) => a.hospitalId.toString() === hospital._id.toString()
  );

  if (aff) {
    aff.status = 'active';
  } else {
    aff = {
      hospitalId: hospital._id,
      status: 'active',
      addedAt: new Date(),
    };
    doctor.hospitalAffiliations.push(aff);
  }

  await doctor.save();

  // Link in hospital
  if (!hospital.linkedDoctors) hospital.linkedDoctors = [];
  if (!hospital.linkedDoctors.some((id) => id.toString() === doctor._id.toString())) {
    hospital.linkedDoctors.push(doctor._id);
    await hospital.save();
  }

  // Mark invite consumed
  invite.status = 'accepted';
  await invite.save();

  // Notify hospital
  if (hospital.userId) {
    notify({
      userId: hospital.userId,
      title: 'Doctor Redeemed Affiliation Token',
      body: `Dr. ${doctor.name} redeemed their invite token and joined your hospital network.`,
      type: 'ops_message',
      relatedId: doctor._id,
      relatedModel: 'Doctor',
      data: { kind: 'affiliation_redeemed', doctorId: String(doctor._id), inviteCode: invite.inviteCode },
    });
  }

  return sendSuccess(res, {
    message: `Invite token redeemed! You are now affiliated with ${hospital.name}.`,
    data: {
      hospital: {
        _id: hospital._id,
        name: hospital.name,
        type: hospital.type,
        address: hospital.address,
      },
      status: 'active',
    },
  });
});


