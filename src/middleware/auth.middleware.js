import User from '../modules/user/user.model.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { ApiError } from '../utils/apiError.js';
import asyncHandler from '../utils/asyncHandler.js';

/**
 * Verifies access token and attaches req.user.
 * Access tokens are short-lived (15m) — clients must use /auth/refresh with their refresh token.
 */
export const verifyJWT = asyncHandler(async (req, _res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    throw ApiError.unauthorized('Authorization header missing or malformed');
  }

  const token = authHeader.split('Bearer ')[1];

  // verifyAccessToken throws JsonWebTokenError / TokenExpiredError — caught by errorHandler
  const decoded = verifyAccessToken(token);

  const user = await User.findById(decoded.userId)
    .select('-__v')
    .lean(); // lean = plain JS object, faster, no mongoose overhead

  if (!user) throw ApiError.unauthorized('User no longer exists');
  if (user.isDeleted) throw ApiError.unauthorized('Account has been deactivated');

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
 *
 * Usage: router.patch('/verify/:userId', verifyJWT, requireRole('admin'), verifyProvider)
 *
 * Note: users created before the `role` field existed have no role in the DB
 * (verifyJWT uses .lean(), which skips schema defaults) — they are treated
 * as 'patient', matching the schema default.
 */
export const requireRole = (...roles) => (req, _res, next) => {
  try {
    const userRole = req.user?.role ?? 'patient';
    if (!roles.includes(userRole)) {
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
