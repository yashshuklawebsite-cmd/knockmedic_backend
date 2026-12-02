import Lab from './lab.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import logger from '../../utils/logger.js';

// Owner-editable fields. Tests (catalog), verification flags, vault and bank
// are managed elsewhere and never writable here.
const SIMPLE_FIELDS = [
  'name', 'type', 'description', 'ownerName',
  'phone', 'email', 'website', 'logo',
  'homeCollectionAvailable', 'homeCollectionCharge', 'acceptsCashOnService',
];

// PATCH /api/v1/labs/me — update the caller's own lab profile.
export const updateMyLab = asyncHandler(async (req, res) => {
  const lab = await Lab.findOne({ userId: req.user._id });
  if (!lab) throw ApiError.notFound('Lab profile not found');

  const body = req.body || {};

  // Registration number is verified: a real change flips to pending re-verify.
  let reverificationTriggered = false;
  if (
    typeof body.registrationNumber === 'string' &&
    body.registrationNumber.trim() &&
    body.registrationNumber.trim() !== lab.registrationNumber
  ) {
    const clash = await Lab.exists({
      registrationNumber: body.registrationNumber.trim(),
      _id: { $ne: lab._id },
    });
    if (clash) throw ApiError.conflict('This registration number is already registered');

    lab.registrationNumber = body.registrationNumber.trim();
    lab.verificationStatus = 'pending';
    lab.isVerified = false;
    lab.verifiedAt = null;
    lab.rejectionReason = null;
    reverificationTriggered = true;
  }

  for (const key of SIMPLE_FIELDS) {
    if (body[key] !== undefined) lab[key] = body[key];
  }

  if (Array.isArray(body.accreditations)) {
    lab.accreditations = body.accreditations.map((a) => String(a).trim()).filter(Boolean);
  }
  if (body.address !== undefined) {
    lab.address = { ...(lab.address?.toObject?.() ?? lab.address), ...body.address };
  }
  if (body.location && Number.isFinite(body.location.lat) && Number.isFinite(body.location.lng)) {
    lab.location = { type: 'Point', coordinates: [body.location.lng, body.location.lat] };
  }
  if (body.timings && typeof body.timings === 'object') {
    lab.timings = {
      is24x7: body.timings.is24x7 ?? lab.timings?.is24x7 ?? false,
      open: body.timings.open ?? lab.timings?.open ?? '07:00',
      close: body.timings.close ?? lab.timings?.close ?? '21:00',
    };
  }

  await lab.save();
  logger.info(`Lab profile updated: ${lab._id}${reverificationTriggered ? ' (re-verification triggered)' : ''}`);

  const clean = lab.toObject();
  delete clean.bankDetails; delete clean.__v;

  return sendSuccess(res, {
    message: reverificationTriggered
      ? 'Profile saved — your registration number changed, so your lab is pending re-verification.'
      : 'Profile updated',
    data: { lab: clean, reverificationTriggered },
  });
});
