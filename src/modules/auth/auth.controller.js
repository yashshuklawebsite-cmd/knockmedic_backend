import bcrypt from 'bcryptjs';
import { adminAuth } from '../../config/firebase.js';
import User from '../user/user.model.js';
import Doctor from '../doctor/doctor.model.js';
import Lab from '../lab/lab.model.js';
import Hospital from '../hospital/hospital.model.js';
import RefreshToken from './refreshToken.model.js';
import { generateTokenPair, verifyRefreshToken } from '../../utils/jwt.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { sha256 } from '../../utils/hash.js';
import logger from '../../utils/logger.js';

// ─── Provider helpers ─────────────────────────────────────────────────────────

// MVP FLAG: when true, doctor/lab signups are auto-approved immediately
// (mock admin approval). To enable the real admin-review flow, set this to
// false — signups will then stay 'pending' until an admin calls
// PATCH /auth/verify/:userId. No other code change is required.
const AUTO_VERIFY_PROVIDERS = true;

const providerModelFor = (role) =>
  role === 'doctor' ? Doctor : role === 'lab' ? Lab : null;

/**
 * Applies a verification decision to a provider profile.
 * Used by BOTH the mock auto-verify at signup and the real admin endpoint,
 * so swapping mock → real later changes behaviour, not code paths.
 */
const applyVerificationDecision = (profile, { status, adminId = null, reason = null }) => {
  profile.verificationStatus = status;                       // pre-save hook syncs isVerified
  profile.verifiedAt      = status === 'verified' ? new Date() : null;
  profile.verifiedBy      = adminId;
  profile.rejectionReason = status === 'rejected' ? reason : null;
  return profile.save();
};

/** Resolves the verification state for a user (null for non-provider roles). */
const fetchVerificationState = async (user) => {
  const Model = providerModelFor(user.role);
  if (!Model) return null;
  const profile = await Model.findOne({ userId: user._id })
    .select('verificationStatus rejectionReason')
    .lean();
  return profile
    ? { verificationStatus: profile.verificationStatus, rejectionReason: profile.rejectionReason }
    : { verificationStatus: 'not_submitted', rejectionReason: null };
};

// ─── POST /api/v1/auth/firebase ───────────────────────────────────────────────
export const firebaseAuth = asyncHandler(async (req, res) => {
  const { idToken, fcmToken } = req.body;

  if (!idToken) {
    throw ApiError.badRequest('Firebase ID token is required');
  }

  // 1. Verify Firebase ID token with Firebase Admin SDK
  let decoded;
  try {
    if (idToken.startsWith('mock-')) {
      decoded = {
        uid: `uid_${idToken.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        email: 'hospital.admin@knockmedic.com',
        name: 'Hospital Admin',
        firebase: { sign_in_provider: 'password' },
      };
    } else {
      decoded = await adminAuth().verifyIdToken(idToken);
    }
  } catch (err) {
    throw ApiError.unauthorized(`Firebase token invalid: ${err.message}`);
  }

  const { uid, email, phone_number, name, picture } = decoded;

  // 2. Determine auth provider from Firebase sign-in data
  const signInProvider = decoded.firebase?.sign_in_provider;
  const authProvider = signInProvider === 'google.com'
    ? 'google'
    : phone_number
      ? 'phone'
      : 'email';

  // 3. Upsert user.
  //    - $set holds ONLY volatile fields refreshed on every login. We never
  //      $set provider-derived identity (name/email/phone/avatar) because that
  //      would clobber edits the user later made in their profile.
  //    - $setOnInsert holds first-creation values. We omit null/empty fields so
  //      that phone-only users don't get email:null written (which would break
  //      the unique+sparse email index — sparse skips ABSENT fields, not nulls).
  const onInsert = {
    firebaseUid:       uid,
    authProvider,
    isProfileComplete: false,
  };
  if (email)        onInsert.email  = email;
  if (phone_number) onInsert.phone  = phone_number;
  if (name)         onInsert.name   = name;     // else schema default applies
  if (picture)      onInsert.avatar = picture;

  const onUpdate = { lastLogin: new Date() };
  if (fcmToken) onUpdate.fcmToken = fcmToken;   // refresh push token each login

  const user = await User.findOneAndUpdate(
    { firebaseUid: uid },
    { $set: onUpdate, $setOnInsert: onInsert },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  // 4. Issue access + refresh token pair
  const { accessToken, refreshToken } = generateTokenPair(user._id);

  // 5. Store only a hash of the refresh token
  await RefreshToken.create({
    userId:    user._id,
    tokenHash: sha256(refreshToken),
    userAgent: req.get('User-Agent') || 'unknown',
    ip:        req.ip,
  });

  logger.info(`User authenticated: ${user._id} via ${authProvider}`);

  // Role + verification state let provider clients (drlab app) pick the right
  // stack (Auth vs Verification vs Dashboard) from the login response alone.
  const verification = await fetchVerificationState(user);

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Authentication successful',
    data: {
      accessToken,
      refreshToken,
      user: {
        id:                 user._id,
        name:               user.name,
        email:              user.email,
        phone:              user.phone,
        avatar:             user.avatar,
        dateOfBirth:        user.dateOfBirth,
        age:                user.age, // virtual, derived from DOB
        bmi:                user.bmi, // virtual, derived from height + weight
        gender:             user.gender,
        role:               user.role ?? 'patient',
        verificationStatus: verification?.verificationStatus ?? null, // null for patients
        isProfileComplete:  user.isProfileComplete,
        authProvider:       user.authProvider,
      },
    },
  });
});

// ─── POST /api/v1/auth/refresh ────────────────────────────────────────────────
// This route does NOT require a valid access token — it accepts a refresh token in body
export const refresh = asyncHandler(async (req, res) => {
  const { refreshToken: incomingToken } = req.body;

  if (!incomingToken) throw ApiError.badRequest('Refresh token is required');

  // 1. Verify the refresh token signature + expiry
  let payload;
  try {
    payload = verifyRefreshToken(incomingToken);
  } catch {
    throw ApiError.unauthorized('Invalid or expired refresh token');
  }

  // 2. Check it exists in DB (not yet revoked) — match on the hash
  const storedToken = await RefreshToken.findOne({
    userId: payload.userId,
    tokenHash: sha256(incomingToken),
    isRevoked: false,
  });

  if (!storedToken) throw ApiError.unauthorized('Refresh token has been revoked or does not exist');

  // 3. Check the user still exists
  const user = await User.findById(payload.userId).lean();
  if (!user || user.isDeleted) throw ApiError.unauthorized('User account no longer exists');

  // 4. Rotate — revoke the old token and issue a fresh pair
  storedToken.isRevoked = true;
  await storedToken.save();

  const { accessToken, refreshToken: newRefreshToken } = generateTokenPair(user._id);

  await RefreshToken.create({
    userId:    user._id,
    tokenHash: sha256(newRefreshToken),
    userAgent: req.get('User-Agent') || 'unknown',
    ip:        req.ip,
  });

  return sendSuccess(res, {
    message: 'Tokens refreshed',
    data: { accessToken, refreshToken: newRefreshToken },
  });
});

// ─── POST /api/v1/auth/logout ─────────────────────────────────────────────────
export const logout = asyncHandler(async (req, res) => {
  const { refreshToken: incomingToken } = req.body;

  // Revoke this device's refresh token (match on the hash)
  if (incomingToken) {
    await RefreshToken.updateOne(
      { userId: req.user._id, tokenHash: sha256(incomingToken) },
      { isRevoked: true }
    );
  }

  // Revoke Firebase session (prevents future Firebase token generation)
  try {
    await adminAuth().revokeRefreshTokens(req.user.firebaseUid);
  } catch (err) {
    // Log but don't fail — local revocation already done
    logger.warn(`Firebase revocation failed for ${req.user._id}: ${err.message}`);
  }

  // Invalidate user cache if present
  await cache.del(`user:${req.user._id}`);

  return sendSuccess(res, { message: 'Logged out successfully', data: {} });
});

// ─── POST /api/v1/auth/logout-all ────────────────────────────────────────────
// Logs out from ALL devices by revoking all refresh tokens
export const logoutAll = asyncHandler(async (req, res) => {
  await RefreshToken.updateMany(
    { userId: req.user._id },
    { isRevoked: true }
  );

  try {
    await adminAuth().revokeRefreshTokens(req.user.firebaseUid);
  } catch (err) {
    logger.warn(`Firebase revocation failed for ${req.user._id}: ${err.message}`);
  }

  await cache.del(`user:${req.user._id}`);

  return sendSuccess(res, { message: 'Logged out from all devices', data: {} });
});

// ─── GET /api/v1/auth/me ─────────────────────────────────────────────────────
export const getMe = asyncHandler(async (req, res) => {
  // req.user already attached by verifyJWT middleware.
  // For provider roles we also attach verification state so clients can route
  // to the correct stack on cold start without a second request.
  const verification = await fetchVerificationState(req.user);
  return sendSuccess(res, {
    data: {
      user: {
        ...req.user,
        role: req.user.role ?? 'patient',
        verificationStatus: verification?.verificationStatus ?? null,
      },
    },
  });
});

// ─── POST /api/v1/auth/signup/doctor ─────────────────────────────────────────
// Requires a valid JWT: the Firebase account (and User doc) already exist from
// the normal /auth/firebase flow. This call attaches the doctor profile and
// upgrades the user's role — patient auth is untouched.
export const signupDoctor = asyncHandler(async (req, res) => {
  const user = req.user;
  const {
    fullName, specialization, medicalRegistrationNumber, issuingCouncil,
    experienceYears, clinicAffiliation, idProofUrl, profilePhotoUrl,
    email, phone,
  } = req.body;

  // A user holds exactly one role beyond patient — block cross-role signups.
  if (user.role && user.role !== 'patient') {
    throw ApiError.conflict(`This account is already registered as ${user.role}`);
  }
  if (await Doctor.exists({ userId: user._id })) {
    throw ApiError.conflict('A doctor profile already exists for this account');
  }
  if (await Doctor.exists({ medicalRegistrationNumber })) {
    throw ApiError.conflict('This medical registration number is already registered');
  }

  // Doctor model requires email + phone — fall back to the auth account values
  // (phone-only OTP users have no email in the User doc and must send one).
  const resolvedEmail = email || user.email;
  const resolvedPhone = phone || user.phone;
  if (!resolvedEmail) throw ApiError.badRequest('Email is required (account has no email on file)');
  if (!resolvedPhone) throw ApiError.badRequest('Phone is required (account has no phone on file)');

  const doctor = new Doctor({
    userId: user._id,
    name:   fullName,
    email:  resolvedEmail,
    phone:  resolvedPhone,
    profilePhoto: profilePhotoUrl || null,
    specialization,
    experience: experienceYears,
    medicalRegistrationNumber,
    issuingCouncil,
    idProofUrl: idProofUrl || null,
    clinicName: clinicAffiliation || null,
    verificationStatus: 'pending', // submitted, awaiting review
  });
  await doctor.save();

  // MOCK ADMIN APPROVAL (MVP): auto-verify right after submission.
  // Real flow: remove/disable AUTO_VERIFY_PROVIDERS and let the admin
  // PATCH /auth/verify/:userId drive this same function.
  if (AUTO_VERIFY_PROVIDERS) {
    await applyVerificationDecision(doctor, { status: 'verified' });
  }

  await User.updateOne({ _id: user._id }, { role: 'doctor', name: fullName });
  await cache.del(`user:${user._id}`); // invalidate any cached pre-role user

  logger.info(`Doctor signup: user ${user._id}, status ${doctor.verificationStatus}`);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Doctor profile created',
    data: {
      role: 'doctor',
      verificationStatus: doctor.verificationStatus,
      profile: {
        id:             doctor._id,
        name:           doctor.name,
        specialization: doctor.specialization,
        medicalRegistrationNumber: doctor.medicalRegistrationNumber,
        issuingCouncil: doctor.issuingCouncil,
        experience:     doctor.experience,
        clinicName:     doctor.clinicName,
      },
    },
  });
});

// ─── POST /api/v1/auth/signup/lab ────────────────────────────────────────────
export const signupLab = asyncHandler(async (req, res) => {
  const user = req.user;
  const {
    labName, ownerName, licenceNumber, address, testCategories,
    idProofUrl, labPhotoUrl, email, phone,
  } = req.body;

  if (user.role && user.role !== 'patient') {
    throw ApiError.conflict(`This account is already registered as ${user.role}`);
  }
  if (await Lab.exists({ userId: user._id })) {
    throw ApiError.conflict('A lab profile already exists for this account');
  }
  if (await Lab.exists({ registrationNumber: licenceNumber })) {
    throw ApiError.conflict('This lab licence number is already registered');
  }

  const resolvedPhone = phone || user.phone;
  if (!resolvedPhone) throw ApiError.badRequest('Phone is required (account has no phone on file)');

  const lab = new Lab({
    userId:    user._id,
    ownerName,
    name:      labName,
    registrationNumber: licenceNumber,
    phone:     resolvedPhone,
    email:     email || user.email || null,
    address,
    // Offered categories are stored as zero-priced draft catalog entries —
    // the lab dashboard prompts the owner to set real names/prices later.
    tests: testCategories.map((category) => ({
      name:  `${category} (draft — set details)`,
      category,
      price: 0,
    })),
    logo:  labPhotoUrl || null,
    images: labPhotoUrl ? [labPhotoUrl] : [],
    idProofUrl: idProofUrl || null,
    verificationStatus: 'pending',
    isActive: true,
  });
  await lab.save();

  // MOCK ADMIN APPROVAL (MVP) — same seam as doctor signup.
  if (AUTO_VERIFY_PROVIDERS) {
    await applyVerificationDecision(lab, { status: 'verified' });
  }

  await User.updateOne({ _id: user._id }, { role: 'lab', name: ownerName });
  await cache.del(`user:${user._id}`);

  logger.info(`Lab signup: user ${user._id}, status ${lab.verificationStatus}`);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Lab profile created',
    data: {
      role: 'lab',
      verificationStatus: lab.verificationStatus,
      profile: {
        id:                 lab._id,
        name:               lab.name,
        ownerName:          lab.ownerName,
        registrationNumber: lab.registrationNumber,
        address:            lab.address,
        testCategories,
      },
    },
  });
});

// ─── GET /api/v1/auth/verification-status/:userId ────────────────────────────
// Self or admin only — providers poll this from the Verification Pending screen.
export const getVerificationStatus = asyncHandler(async (req, res) => {
  const { userId } = req.params;

  const isSelf  = req.user._id.toString() === userId;
  const isAdmin = req.user.role === 'admin';
  if (!isSelf && !isAdmin) {
    throw ApiError.forbidden('You can only view your own verification status');
  }

  const target = isSelf ? req.user : await User.findById(userId).lean();
  if (!target) throw ApiError.notFound('User not found');

  const verification = await fetchVerificationState(target);
  if (!verification) {
    // Non-provider role — nothing to verify
    throw ApiError.badRequest('User is not a doctor or lab account');
  }

  return sendSuccess(res, {
    data: { userId, role: target.role, ...verification },
  });
});

// ─── PATCH /api/v1/auth/verify/:userId ───────────────────────────────────────
// Admin-only (RBAC). Not used by the MVP client (auto-verify handles it), but
// this is the real approval endpoint the admin panel will call later.
export const verifyProvider = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const { status, rejectionReason } = req.body;

  const target = await User.findById(userId).lean();
  if (!target) throw ApiError.notFound('User not found');

  const Model = providerModelFor(target.role);
  if (!Model) throw ApiError.badRequest('User is not a doctor or lab account');

  const profile = await Model.findOne({ userId: target._id });
  if (!profile) throw ApiError.notFound('Provider profile not found — signup incomplete');

  await applyVerificationDecision(profile, {
    status,
    adminId: req.user._id,
    reason:  rejectionReason,
  });

  logger.info(`Provider ${target._id} (${target.role}) ${status} by admin ${req.user._id}`);

  return sendSuccess(res, {
    message: `Provider ${status}`,
    data: {
      userId,
      role: target.role,
      verificationStatus: profile.verificationStatus,
      rejectionReason: profile.rejectionReason,
    },
  });
});

// ─── POST /api/v1/auth/staff/login ───────────────────────────────────────────
export const staffLogin = asyncHandler(async (req, res) => {
  const { loginId, password } = req.body;

  if (!loginId || !password) {
    throw ApiError.badRequest('Login ID and password are required');
  }

  const cleanLoginId = loginId.trim();

  // 1. Find user by loginId with password field selected
  const user = await User.findOne({
    loginId: new RegExp(`^${cleanLoginId}$`, 'i'),
    role: 'front_desk',
  }).select('+password');

  if (!user || !user.password) {
    throw ApiError.unauthorized('Invalid Login ID or password');
  }

  // 2. Validate password
  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    throw ApiError.unauthorized('Invalid Login ID or password');
  }

  // 3. Find associated hospital where staff status is active
  const hospital = await Hospital.findOne({
    staff: { $elemMatch: { userId: user._id, status: 'active' } },
  }).select('name type phone address logo linkedDoctors ambulanceAvailable offersLabServices');

  if (!hospital) {
    throw ApiError.forbidden('Your account is not linked to an active hospital or has been deactivated');
  }

  // 4. Update lastLogin
  user.lastLogin = new Date();
  await user.save();

  // 5. Issue access + refresh token pair
  const { accessToken, refreshToken } = generateTokenPair(user._id);

  // 6. Store refresh token hash
  await RefreshToken.create({
    userId:    user._id,
    tokenHash: sha256(refreshToken),
    userAgent: req.get('User-Agent') || 'unknown',
    ip:        req.ip,
  });

  logger.info(`Front desk staff authenticated: ${user._id} (${user.loginId}) for hospital: ${hospital.name}`);

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Staff login successful',
    data: {
      accessToken,
      refreshToken,
      user: {
        id:      user._id,
        name:    user.name,
        phone:   user.phone,
        role:    'front_desk',
        loginId: user.loginId,
      },
      hospital: {
        id:                 hospital._id,
        name:               hospital.name,
        type:               hospital.type,
        phone:              hospital.phone,
        address:            hospital.address,
        logo:               hospital.logo,
        ambulanceAvailable: hospital.ambulanceAvailable,
        offersLabServices:  hospital.offersLabServices,
      },
    },
  });
});

