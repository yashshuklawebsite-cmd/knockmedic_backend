import express from 'express';
import { listAllWithdrawals, adminTransitionWithdrawal } from './payout.controller.js';
import { verifyJWT, requireRole } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { transitionSchema } from './payout.validation.js';

const router = express.Router();
router.use(verifyJWT);

// Admin-only: driven by the admin panel (or a future RazorpayX payout webhook).
router.get('/withdrawals', requireRole('admin'), listAllWithdrawals);
router.patch('/withdrawals/:id/status',
  requireRole('admin'),
  validate(mongoIdSchema('id'), 'params'),
  validate(transitionSchema),
  adminTransitionWithdrawal,
);

export default router;
