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
