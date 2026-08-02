import Lab from './lab.model.js';
import LabDraft from './labDraft.model.js';
import User from '../user/user.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { uploadBufferToCloudinary } from '../../config/cloudinary.js';
import logger from '../../utils/logger.js';

// No approval gate in this product — a completed onboarding is verified
// immediately. Documents are still collected/stored for record-keeping.
const AUTO_VERIFY = true;

// ─── GET /api/v1/labs/me ──────────────────────────────────────────────────────
// The caller's own Lab profile (or null if not onboarded yet).
export const getMyLab = asyncHandler(async (req, res) => {
  const lab = await Lab.findOne({ userId: req.user._id })
    .select('-__v')
    .lean();
  return sendSuccess(res, { data: { lab: lab ?? null } });
});

// ─── GET /api/v1/labs/onboarding/draft ────────────────────────────────────────
export const getLabDraft = asyncHandler(async (req, res) => {
  const draft = await LabDraft.findOne({ userId: req.user._id }).lean();
  return sendSuccess(res, {
    data: { draft: draft ? { data: draft.data, lastStep: draft.lastStep } : null },
  });
});

// ─── PUT /api/v1/labs/onboarding/draft ────────────────────────────────────────
export const saveLabDraft = asyncHandler(async (req, res) => {
  if (req.user.role === 'lab') {
    throw ApiError.conflict('Lab profile already completed');
  }
  const { data, lastStep } = req.body;
  const draft = await LabDraft.findOneAndUpdate(
    { userId: req.user._id },
    { $set: { data, lastStep } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  return sendSuccess(res, {
    message: 'Draft saved',
    data: { draft: { data: draft.data, lastStep: draft.lastStep } },
  });
});

// ─── POST /api/v1/labs/onboarding/upload ──────────────────────────────────────
// multipart/form-data (field "file") → Cloudinary. `docType` groups the file
// (idProof | logo). Returns the secure URL.
export const uploadLabDoc = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded (field name: "file")');

  const docType = ['idProof', 'logo'].includes(req.body?.docType) ? req.body.docType : 'misc';

  const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
    folder:   `knockmedic/labs/${req.user._id}/${docType}`,
    filename: req.file.originalname,
    mimetype: req.file.mimetype,
  });

  return sendSuccess(res, {
    message: 'File uploaded',
    data: { url: uploaded.secure_url, docType },
  });
});

// ─── POST /api/v1/labs/onboarding/complete ────────────────────────────────────
// The single web submit. Creates the Lab profile from all collected fields,
// upgrades the user's role, auto-verifies (no review gate), clears the draft.
export const completeLabOnboarding = asyncHandler(async (req, res) => {
  const user = req.user;
  const {
    labName, ownerName, labType, registrationNumber, accreditations,
    idProofUrl, logoUrl, phone, email, website, address, location,
    homeCollectionAvailable, homeCollectionCharge, timings, tests,
  } = req.body;

  if (user.role && user.role !== 'patient') {
    throw ApiError.conflict(`This account is already registered as ${user.role}`);
  }
  if (await Lab.exists({ userId: user._id })) {
    throw ApiError.conflict('A lab profile already exists for this account');
  }
  if (await Lab.exists({ registrationNumber })) {
    throw ApiError.conflict('This lab registration number is already registered');
  }

  const resolvedPhone = phone || user.phone;
  if (!resolvedPhone) throw ApiError.badRequest('Phone is required (account has no phone on file)');

  const lab = new Lab({
    userId:    user._id,
    ownerName,
    name:      labName,
    type:      labType || 'Diagnostic Lab',
    registrationNumber,
    accreditations: accreditations || [],
    idProofUrl: idProofUrl || null,
    logo:  logoUrl || null,
    images: logoUrl ? [logoUrl] : [],
    phone: resolvedPhone,
    email: email || user.email || null,
    website: website || null,
    address,
    ...(location
      ? { location: { type: 'Point', coordinates: [location.lng, location.lat] } }
      : {}),
    homeCollectionAvailable: !!homeCollectionAvailable,
    homeCollectionCharge: homeCollectionCharge ?? 0,
    ...(timings ? { timings } : {}),
    tests: tests.map((t) => ({ name: t.name, category: t.category || 'Other', price: t.price })),
    verificationStatus: AUTO_VERIFY ? 'verified' : 'pending',
    verifiedAt: AUTO_VERIFY ? new Date() : null,
    isActive: true,
  });
  await lab.save(); // pre-save hook syncs isVerified from verificationStatus

  await User.updateOne({ _id: user._id }, { role: 'lab', name: ownerName });
  await LabDraft.deleteOne({ userId: user._id });
  await cache.del(`user:${user._id}`);

  logger.info(`Lab onboarding completed: user ${user._id}, status ${lab.verificationStatus}`);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Onboarding complete',
    data: {
      role: 'lab',
      verificationStatus: lab.verificationStatus,
      lab: {
        id: lab._id,
        name: lab.name,
        ownerName: lab.ownerName,
        registrationNumber: lab.registrationNumber,
        testCount: lab.tests.length,
      },
    },
  });
});
