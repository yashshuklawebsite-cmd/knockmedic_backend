import Doctor from './doctor.model.js';
import DoctorDraft from './doctorDraft.model.js';
import User from '../user/user.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { uploadBufferToCloudinary } from '../../config/cloudinary.js';
import logger from '../../utils/logger.js';

// No approval gate in this product — a completed onboarding is verified
// immediately. Documents are still collected/stored for record-keeping.
const AUTO_VERIFY = true;

// Minimal availability presets. The full weekly editor is a later phase; here we
// just seed a sensible recurring schedule so slot generation has something to use.
const availabilityFromPreset = (preset) => {
  const day = (name, isAvailable, startTime = '09:00', endTime = '18:00') => ({
    day: name, isAvailable, startTime, endTime, slotDurationMinutes: 30,
  });
  const weekdays = (s, e) => [
    day('Monday', true, s, e), day('Tuesday', true, s, e), day('Wednesday', true, s, e),
    day('Thursday', true, s, e), day('Friday', true, s, e),
    day('Saturday', false), day('Sunday', false),
  ];
  switch (preset) {
    case 'weekdays_10_7': return weekdays('10:00', '19:00');
    case 'all_week_9_6':  return [
      day('Monday', true), day('Tuesday', true), day('Wednesday', true), day('Thursday', true),
      day('Friday', true), day('Saturday', true), day('Sunday', true),
    ];
    case 'custom_later':  return undefined; // fall back to model default
    case 'weekdays_9_6':
    default:              return weekdays('09:00', '18:00');
  }
};

// ─── GET /api/v1/doctors/me ───────────────────────────────────────────────────
// Returns the caller's own Doctor profile (or null if not onboarded yet). Used
// by the web app to decide onboarding-vs-dashboard and to prefill on return.
export const getMyDoctor = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id })
    .select('-__v -bankDetails -razorpayAccountId -fcmToken')
    .lean();
  return sendSuccess(res, { data: { doctor: doctor ?? null } });
});

// ─── GET /api/v1/doctors/onboarding/draft ─────────────────────────────────────
export const getOnboardingDraft = asyncHandler(async (req, res) => {
  const draft = await DoctorDraft.findOne({ userId: req.user._id }).lean();
  return sendSuccess(res, {
    data: { draft: draft ? { data: draft.data, lastStep: draft.lastStep } : null },
  });
});

// ─── PUT /api/v1/doctors/onboarding/draft ─────────────────────────────────────
// Idempotent upsert — the form autosaves partial state here between steps.
export const saveOnboardingDraft = asyncHandler(async (req, res) => {
  // Block drafts once the doctor is fully onboarded (nothing to resume).
  if (req.user.role === 'doctor') {
    throw ApiError.conflict('Doctor profile already completed');
  }
  const { data, lastStep } = req.body;
  const draft = await DoctorDraft.findOneAndUpdate(
    { userId: req.user._id },
    { $set: { data, lastStep } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  return sendSuccess(res, {
    message: 'Draft saved',
    data: { draft: { data: draft.data, lastStep: draft.lastStep } },
  });
});

// ─── POST /api/v1/doctors/onboarding/upload ───────────────────────────────────
// multipart/form-data (field "file") → Cloudinary. `docType` groups the file
// into a subfolder (degree | idProof | photo). Returns the secure URL.
export const uploadDoctorDoc = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded (field name: "file")');

  const docType = ['degree', 'idProof', 'photo'].includes(req.body?.docType)
    ? req.body.docType
    : 'misc';

  const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
    folder:   `knockmedic/doctors/${req.user._id}/${docType}`,
    filename: req.file.originalname,
    mimetype: req.file.mimetype,
  });

  return sendSuccess(res, {
    message: 'File uploaded',
    data: { url: uploaded.secure_url, docType },
  });
});

// ─── POST /api/v1/doctors/onboarding/complete ─────────────────────────────────
// The single web submit. Creates the Doctor profile from all collected fields,
// upgrades the user's role, auto-verifies (no review gate), clears the draft.
export const completeOnboarding = asyncHandler(async (req, res) => {
  const user = req.user;
  const {
    fullName, specialization, medicalRegistrationNumber, issuingCouncil,
    experienceYears, qualifications, registrationDocumentUrl, idProofUrl,
    profilePhotoUrl, clinicAffiliation, consultationFee, clinicAddress,
    location, availabilityPreset, email, phone,
  } = req.body;

  if (user.role && user.role !== 'patient') {
    throw ApiError.conflict(`This account is already registered as ${user.role}`);
  }
  if (await Doctor.exists({ userId: user._id })) {
    throw ApiError.conflict('A doctor profile already exists for this account');
  }
  if (await Doctor.exists({ medicalRegistrationNumber })) {
    throw ApiError.conflict('This medical registration number is already registered');
  }

  // Phone-only (OTP) providers have no email; Google providers have no phone.
  // Neither is mandatory — store whatever the account has.
  const resolvedEmail = email || user.email || null;
  const resolvedPhone = phone || user.phone || null;

  const weeklySchedule = availabilityFromPreset(availabilityPreset);

  const hasAllDocs = !!(registrationDocumentUrl && idProofUrl);

  const doctor = new Doctor({
    userId: user._id,
    name:   fullName,
    email:  resolvedEmail,
    phone:  resolvedPhone,
    profilePhoto: profilePhotoUrl || null,
    specialization,
    // Onboarding sends a plain string list; the schema now stores structured
    // { degree } objects, so normalize before saving (avoids a cast error).
    qualifications: (qualifications || []).map((q) =>
      typeof q === 'string' ? { degree: q } : q
    ),
    experience: experienceYears,
    medicalRegistrationNumber,
    issuingCouncil,
    registrationDocument: registrationDocumentUrl || null,
    idProofUrl: idProofUrl || null,
    clinicName: clinicAffiliation || null,
    ...(clinicAddress ? { clinicAddress } : {}),
    ...(location
      ? { location: { type: 'Point', coordinates: [location.lng, location.lat] } }
      : {}),
    fees: { clinic: consultationFee ?? 0, video: 0, emergency: 0 },
    ...(weeklySchedule ? { weeklySchedule } : {}),
    // Gate verified status on having uploaded both degree certificate & govt ID
    verificationStatus: (AUTO_VERIFY && hasAllDocs) ? 'verified' : 'pending',
    verifiedAt: (AUTO_VERIFY && hasAllDocs) ? new Date() : null,
  });
  await doctor.save(); // pre-save hook syncs isVerified from verificationStatus

  await User.updateOne({ _id: user._id }, { role: 'doctor', name: fullName });
  await DoctorDraft.deleteOne({ userId: user._id });
  await cache.del(`user:${user._id}`);

  logger.info(`Doctor onboarding completed: user ${user._id}, status ${doctor.verificationStatus}`);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Onboarding complete',
    data: {
      role: 'doctor',
      verificationStatus: doctor.verificationStatus,
      doctor: {
        id: doctor._id,
        name: doctor.name,
        specialization: doctor.specialization,
        experience: doctor.experience,
        medicalRegistrationNumber: doctor.medicalRegistrationNumber,
      },
    },
  });
});
