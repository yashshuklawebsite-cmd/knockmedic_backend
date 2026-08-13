import express from 'express';
import {
  firebaseAuth, getMe, refresh, logout, logoutAll,
  signupDoctor, signupLab, getVerificationStatus, verifyProvider,
  staffLogin,
} from './auth.controller.js';
import { verifyJWT, requireRole } from '../../middleware/auth.middleware.js';
import { authRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import {
  firebaseAuthSchema, refreshSchema, logoutSchema,
  signupDoctorSchema, signupLabSchema, verifyProviderSchema,
} from './auth.validation.js';

const router = express.Router();

// Public routes — rate-limited tightly against brute force
router.post('/firebase',    authRateLimiter, validate(firebaseAuthSchema), firebaseAuth);
router.post('/refresh',     authRateLimiter, validate(refreshSchema),      refresh);
router.post('/staff/login', authRateLimiter, staffLogin);

// Protected routes
router.get( '/me',         verifyJWT, getMe);
router.post('/logout',     verifyJWT, validate(logoutSchema), logout);
router.post('/logout-all', verifyJWT, logoutAll);

// Provider onboarding — Firebase account exists first (via /firebase), then the
// role-specific profile is attached here. Rate-limited like other auth writes.
router.post('/signup/doctor', authRateLimiter, verifyJWT, validate(signupDoctorSchema), signupDoctor);
router.post('/signup/lab',    authRateLimiter, verifyJWT, validate(signupLabSchema),    signupLab);

// Verification — status is self/admin-readable; the decision endpoint is
// admin-only via RBAC (unused by MVP clients while auto-verify is on).
router.get(
  '/verification-status/:userId',
  verifyJWT,
  validate(mongoIdSchema('userId'), 'params'),
  getVerificationStatus
);
router.patch(
  '/verify/:userId',
  verifyJWT,
  requireRole('admin'),
  validate(mongoIdSchema('userId'), 'params'),
  validate(verifyProviderSchema),
  verifyProvider
);

export default router;
