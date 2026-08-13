import User from '../modules/user/user.model.js';
import Hospital from '../modules/hospital/hospital.model.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { ApiError } from '../utils/apiError.js';
import asyncHandler from '../utils/asyncHandler.js';

/**
 * Verifies access token and attaches req.user.
 * Access tokens are short-lived (15m) — clients must use /auth/refresh with their refresh token.
 */
export const verifyJWT = asyncHandler(async (req, _res, next) => {
  let token = null;

  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.split('Bearer ')[1];
  } else if (req.cookies?.accessToken) {
    token = req.cookies.accessToken;
  }

  if (!token) {
    throw ApiError.unauthorized('Authentication token missing or invalid');
  }

  // verifyAccessToken throws JsonWebTokenError / TokenExpiredError — caught by errorHandler
  const decoded = verifyAccessToken(token);

  const user = await User.findById(decoded.userId)
    .select('-__v')
    .lean(); // lean = plain JS object, faster, no mongoose overhead

  if (!user) throw ApiError.unauthorized('User no longer exists');
  if (user.isDeleted) throw ApiError.unauthorized('Account has been deactivated');

  // Auto-detect role if user is a hospital owner or front desk staff
  if (!user.role || user.role === 'patient') {
    const isHospital = await Hospital.exists({ userId: user._id });
    if (isHospital) {
      user.role = 'hospital';
      await User.findByIdAndUpdate(user._id, { role: 'hospital' });
    } else {
      const isStaff = await Hospital.exists({ 'staff.userId': user._id, 'staff.status': 'active' });
      if (isStaff) {
        user.role = 'front_desk';
        await User.findByIdAndUpdate(user._id, { role: 'front_desk' });
      }
    }
  }

  req.user = user;
  next();
});

/**
 * Optional auth — attaches req.user if valid token present, but doesn't block request.
 * Useful for endpoints that show different data for logged-in vs guest users.
 */
export const optionalJWT = asyncHandler(async (req, _res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return next();

  try {
    const token = authHeader.split('Bearer ')[1];
    const decoded = verifyAccessToken(token);
    const user = await User.findById(decoded.userId).select('-__v').lean();
    if (user && !user.isDeleted) req.user = user;
  } catch {
    // Silently ignore — token invalid or expired, treat as guest
  }
  next();
});

/**
 * RBAC guard — restricts an endpoint to the given roles.
 * Must be used AFTER verifyJWT (relies on req.user).
 */
export const requireRole = (...roles) => async (req, _res, next) => {
  try {
    let userRole = req.user?.role ?? 'patient';
    if (!roles.includes(userRole)) {
      if (roles.includes('hospital') && req.user?._id) {
        const isHosp = await Hospital.exists({ userId: req.user._id });
        if (isHosp) {
          req.user.role = 'hospital';
          await User.findByIdAndUpdate(req.user._id, { role: 'hospital' });
          return next();
        }
      }
      if (roles.includes('front_desk') && req.user?._id) {
        const isStaff = await Hospital.exists({ 'staff.userId': req.user._id, 'staff.status': 'active' });
        if (isStaff) {
          req.user.role = 'front_desk';
          return next();
        }
      }
      return next(ApiError.forbidden(`Access restricted to: ${roles.join(', ')}`));
    }
    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Ensures the user has completed their profile before accessing certain endpoints.
 * Must be used AFTER verifyJWT.
 */
export const requireCompleteProfile = (req, _res, next) => {
  try {
    if (!req.user?.isProfileComplete) {
      return next(ApiError.forbidden('Please complete your profile to access this feature'));
    }
    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Resolves the Hospital document for an authenticated user:
 * - If role === 'hospital', looks up by hospital.userId
 * - If role === 'front_desk', looks up by active hospital.staff.userId
 */
export const resolveHospitalContext = async (user) => {
  if (!user) {
    throw ApiError.unauthorized('Authentication required');
  }

  if (user.role === 'hospital') {
    const hospital = await Hospital.findOne({ userId: user._id });
    if (!hospital) {
      throw ApiError.notFound('Hospital profile not found');
    }
    return hospital;
  }

  if (user.role === 'front_desk') {
    const hospital = await Hospital.findOne({
      staff: { $elemMatch: { userId: user._id, status: 'active' } },
    });
    if (!hospital) {
      throw ApiError.forbidden('Staff account is not affiliated with an active hospital or has been deactivated');
    }
    return hospital;
  }

  throw ApiError.forbidden('User does not have hospital or front-desk permissions');
};

