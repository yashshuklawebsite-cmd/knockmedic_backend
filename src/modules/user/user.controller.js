import User from './user.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { cloudinary, uploadBufferToCloudinary } from '../../config/cloudinary.js';

const USER_CACHE_TTL = 300; // 5 minutes
const userCacheKey = (id) => `user:${id}`;

// `age` and `bmi` are Mongoose virtuals, so they are dropped by `.lean()`
// queries. Every response that returns a lean user runs it through this so the
// client always gets a single, consistent computed age (years, from DOB) and
// BMI (from medical height + weight).
const computeAge = (dob) => {
  if (!dob) return null;
  const ms = Date.now() - new Date(dob).getTime();
  if (Number.isNaN(ms)) return null;
  return Math.floor(ms / (365.25 * 24 * 60 * 60 * 1000));
};
const computeBmi = (medicalInfo) => {
  const h = medicalInfo?.height, w = medicalInfo?.weight;
  if (!h || !w) return null;
  const m = h / 100;
  return +(w / (m * m)).toFixed(1);
};
const withAge = (user) =>
  (user ? { ...user, age: computeAge(user.dateOfBirth), bmi: computeBmi(user.medicalInfo) } : user);

// ─── POST /api/v1/users/avatar/upload ─────────────────────────────────────────
// multipart/form-data (field "file") → uploads to Cloudinary and sets the avatar.
export const uploadAvatar = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No image uploaded (field name: "file")');

  const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
    folder:   `knockmedic/avatars/${req.user._id}`,
    filename: req.file.originalname,
    mimetype: req.file.mimetype,
  });

  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: { avatar: uploaded.secure_url } },
    { new: true, select: '-__v -firebaseUid' },
  ).lean();

  await cache.del(userCacheKey(req.user._id));
  return sendSuccess(res, { message: 'Avatar updated', data: { user: withAge(user) } });
});

// ─── GET /api/v1/users/profile ────────────────────────────────────────────────
export const getProfile = asyncHandler(async (req, res) => {
  const cacheKey = userCacheKey(req.user._id);

  // Try cache first
  const cached = await cache.get(cacheKey);
  if (cached) {
    return sendSuccess(res, { data: { user: withAge(cached) } });
  }

  const user = await User.findById(req.user._id).select('-__v -firebaseUid').lean();
  if (!user) throw ApiError.notFound('User not found');

  await cache.set(cacheKey, user, USER_CACHE_TTL);

  return sendSuccess(res, { data: { user: withAge(user) } });
});

// ─── PATCH /api/v1/users/profile ─────────────────────────────────────────────
export const updateProfile = asyncHandler(async (req, res) => {
  // Only whitelist specific fields — never let the body drive $set directly
  const { name, email, phone, dateOfBirth, gender, fcmToken } = req.body;

  const updates = {};
  if (name        !== undefined) updates.name        = name;
  if (email       !== undefined) updates.email       = email ? email : undefined; // '' clears
  if (phone       !== undefined) updates.phone       = phone ? phone : undefined;
  if (dateOfBirth !== undefined) updates.dateOfBirth = new Date(dateOfBirth);
  if (gender      !== undefined) updates.gender      = gender;
  if (fcmToken    !== undefined) updates.fcmToken    = fcmToken;

  // Auto-flag profile as complete when core fields are set
  const user = await User.findById(req.user._id);
  if (!user) throw ApiError.notFound('User not found');

  Object.assign(user, updates);
  user.isProfileComplete = user.checkProfileComplete();
  try {
    await user.save();
  } catch (err) {
    if (err.code === 11000) {
      const field = Object.keys(err.keyPattern || {})[0] || 'email or phone';
      throw ApiError.conflict(`That ${field} is already in use by another account`);
    }
    throw err;
  }

  // Invalidate cache
  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, {
    message: 'Profile updated',
    data: { user: user.toJSON() },
  });
});

// ─── PATCH /api/v1/users/avatar ───────────────────────────────────────────────
export const updateAvatar = asyncHandler(async (req, res) => {
  const { avatarUrl } = req.body;
  if (!avatarUrl) throw ApiError.badRequest('avatarUrl is required');

  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: { avatar: avatarUrl } },
    { new: true, select: '-__v -firebaseUid' }
  ).lean();

  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, { message: 'Avatar updated', data: { user } });
});

// ─── POST /api/v1/users/addresses ────────────────────────────────────────────
export const addAddress = asyncHandler(async (req, res) => {
  const { street, city, state, country, pincode, label, isDefault } = req.body;

  const user = await User.findById(req.user._id);
  if (!user) throw ApiError.notFound('User not found');

  // Enforce max 5 addresses
  if (user.addresses.length >= 5) {
    throw ApiError.badRequest('Maximum 5 addresses allowed. Please delete one first.');
  }

  // If this is default, unset existing defaults
  if (isDefault) {
    user.addresses.forEach((addr) => { addr.isDefault = false; });
  }

  user.addresses.push({ street, city, state, country, pincode, label, isDefault: !!isDefault });
  await user.save();
  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Address added',
    data: { addresses: user.addresses },
  });
});

// ─── PATCH /api/v1/users/addresses/:addressId ─────────────────────────────────
export const updateAddress = asyncHandler(async (req, res) => {
  const { addressId } = req.params;

  const user = await User.findById(req.user._id);
  if (!user) throw ApiError.notFound('User not found');

  const address = user.addresses.id(addressId);
  if (!address) throw ApiError.notFound('Address not found');

  const { street, city, state, country, pincode, label, isDefault } = req.body;

  if (isDefault) {
    user.addresses.forEach((addr) => { addr.isDefault = false; });
  }

  Object.assign(address, { street, city, state, country, pincode, label, isDefault: !!isDefault });
  await user.save();
  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, { message: 'Address updated', data: { addresses: user.addresses } });
});

// ─── DELETE /api/v1/users/addresses/:addressId ────────────────────────────────
export const deleteAddress = asyncHandler(async (req, res) => {
  const { addressId } = req.params;

  const user = await User.findById(req.user._id);
  if (!user) throw ApiError.notFound('User not found');

  const address = user.addresses.id(addressId);
  if (!address) throw ApiError.notFound('Address not found');

  address.deleteOne();
  await user.save();
  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, { message: 'Address deleted', data: { addresses: user.addresses } });
});

// ─── POST /api/v1/users/emergency-contacts ────────────────────────────────────
export const addEmergencyContact = asyncHandler(async (req, res) => {
  const { name, relationship, phone } = req.body;

  const user = await User.findById(req.user._id);
  if (!user) throw ApiError.notFound('User not found');

  if (user.emergencyContacts.length >= 3) {
    throw ApiError.badRequest('Maximum 3 emergency contacts allowed.');
  }

  user.emergencyContacts.push({ name, relationship, phone });
  await user.save();
  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Emergency contact added',
    data: { emergencyContacts: user.emergencyContacts },
  });
});

// ─── DELETE /api/v1/users/emergency-contacts/:contactId ───────────────────────
export const deleteEmergencyContact = asyncHandler(async (req, res) => {
  const { contactId } = req.params;

  const user = await User.findById(req.user._id);
  if (!user) throw ApiError.notFound('User not found');

  const contact = user.emergencyContacts.id(contactId);
  if (!contact) throw ApiError.notFound('Contact not found');

  contact.deleteOne();
  await user.save();
  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, {
    message: 'Emergency contact deleted',
    data: { emergencyContacts: user.emergencyContacts },
  });
});

// ─── PATCH /api/v1/users/medical-info ────────────────────────────────────────
export const updateMedicalInfo = asyncHandler(async (req, res) => {
  const { bloodGroup, allergies, chronicDiseases, currentMeds, height, weight } = req.body;

  const updates = {};
  if (bloodGroup       !== undefined) updates['medicalInfo.bloodGroup']       = bloodGroup;
  if (allergies        !== undefined) updates['medicalInfo.allergies']        = allergies;
  if (chronicDiseases  !== undefined) updates['medicalInfo.chronicDiseases']  = chronicDiseases;
  if (currentMeds      !== undefined) updates['medicalInfo.currentMeds']      = currentMeds;
  if (height           !== undefined) updates['medicalInfo.height']           = height;
  if (weight           !== undefined) updates['medicalInfo.weight']           = weight;

  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: updates },
    { new: true, select: '-__v -firebaseUid' }
  ).lean();

  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, { message: 'Medical info updated', data: { user: withAge(user) } });
});

// ─── PATCH /api/v1/users/location ────────────────────────────────────────────
export const updateLocation = asyncHandler(async (req, res) => {
  const { longitude, latitude } = req.body;

  await User.findByIdAndUpdate(req.user._id, {
    $set: {
      'location.coordinates': [longitude, latitude],
      'location.lastUpdated': new Date(),
    },
  });

  // Don't cache location — it changes frequently
  return sendSuccess(res, { message: 'Location updated', data: {} });
});

// ─── DELETE /api/v1/users/account ────────────────────────────────────────────
export const deleteAccount = asyncHandler(async (req, res) => {
  // Soft delete — we never hard-delete medical data
  await User.findByIdAndUpdate(req.user._id, {
    $set: {
      isDeleted: true,
      deletedAt: new Date(),
      fcmToken:  null, // Stop sending push notifications immediately
    },
  });

  await cache.del(userCacheKey(req.user._id));

  return sendSuccess(res, { message: 'Account deactivated', data: {} });
});
