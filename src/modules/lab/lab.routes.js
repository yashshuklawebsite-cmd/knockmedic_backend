import express from 'express';
import {
  listLabs, getTestCategories, getNearbyLabs, getLabById,
} from './lab.controller.js';
import {
  createBooking, getMyBookings, getBookingById, cancelBooking,
} from './labBooking.controller.js';
import {
  getMyLab, getLabDraft, saveLabDraft, uploadLabDoc, completeLabOnboarding,
} from './labOnboarding.controller.js';
import { updateMyLab } from './labProfile.controller.js';
import { updateLabProfileSchema } from './labProfile.validation.js';
import { getLabAvailability, updateLabAvailability, getAvailableSlots } from './labAvailability.controller.js';
import { labAvailabilitySchema } from './lab.validation.js';
import { getLabDashboard } from './labDashboard.controller.js';
import { getLabWallet, getWalletLedger, getWalletWithdrawals, updateWalletBank, requestWithdrawal } from './labWallet.controller.js';
import { bankSchema, vaultWithdrawSchema } from '../doctor/doctorWallet.validation.js';
import { getIncomingBookings, updateBookingStatus } from './labBookingsManage.controller.js';
import { getCatalog, addTest, updateTest, toggleTest, deleteTest } from './labCatalog.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { searchRateLimiter, uploadRateLimiter, authRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { labDocUpload, ensureUploadsConfigured } from '../../config/cloudinary.js';
import {
  listLabsQuerySchema, nearbyLabsQuerySchema,
  createBookingSchema, bookingHistoryQuerySchema, cancelBookingSchema, bookingStatusSchema,
} from './lab.validation.js';
import { saveLabDraftSchema, completeLabOnboardingSchema } from './labOnboarding.validation.js';
import { catalogTestSchema } from './lab.validation.js';

const router = express.Router();

router.use(verifyJWT);

// ── Self-service onboarding (static paths declared before '/:id') ────────────
router.get('/me', getMyLab);
router.patch('/me', validate(updateLabProfileSchema), updateMyLab);
router.get('/dashboard', getLabDashboard);

// -- Availability (lab owner config; static before '/:id') --
router.get('/availability', getLabAvailability);
router.put('/availability', validate(labAvailabilitySchema), updateLabAvailability);

// -- Wallet (withdrawal/ledger/bank; declared before '/:id') --
router.get('/wallet', getLabWallet);
router.get('/wallet/ledger', getWalletLedger);
router.get('/wallet/withdrawals', getWalletWithdrawals);
router.put('/wallet/bank', validate(bankSchema), updateWalletBank);
router.post('/wallet/withdraw', validate(vaultWithdrawSchema), requestWithdrawal);

// -- Test catalog management (static paths before '/:id') --
router.get('/catalog', getCatalog);
router.post('/catalog', validate(catalogTestSchema), addTest);
router.patch('/catalog/:testId', validate(mongoIdSchema('testId'), 'params'), validate(catalogTestSchema), updateTest);
router.patch('/catalog/:testId/toggle', validate(mongoIdSchema('testId'), 'params'), toggleTest);
router.delete('/catalog/:testId', validate(mongoIdSchema('testId'), 'params'), deleteTest);
router.get('/onboarding/draft', getLabDraft);
router.put('/onboarding/draft', validate(saveLabDraftSchema), saveLabDraft);
router.post('/onboarding/upload',
  uploadRateLimiter,
  ensureUploadsConfigured,
  labDocUpload.single('file'),
  uploadLabDoc,
);
router.post('/onboarding/complete',
  authRateLimiter,
  validate(completeLabOnboardingSchema),
  completeLabOnboarding,
);

// ── Bookings (static '/bookings' segment declared before '/:id') ────────────
router.post('/bookings',            validate(createBookingSchema),                 createBooking);
router.get( '/bookings',            validate(bookingHistoryQuerySchema, 'query'),  getMyBookings);
router.get( '/bookings/incoming',   getIncomingBookings); // lab-owner side
router.get( '/bookings/:id',        validate(mongoIdSchema('id'), 'params'),       getBookingById);
router.patch('/bookings/:id/cancel', validate(mongoIdSchema('id'), 'params'), validate(cancelBookingSchema), cancelBooking);
router.patch('/bookings/:id/status', validate(mongoIdSchema('id'), 'params'), validate(bookingStatusSchema), updateBookingStatus); // lab-owner side

// ── Browse ──────────────────────────────────────────────────────────────────
router.get('/categories', getTestCategories);
router.get('/nearby',     searchRateLimiter, validate(nearbyLabsQuerySchema, 'query'), getNearbyLabs);
// Patient-facing bookable slots for a lab on a date (before '/:id').
router.get('/:labId/available-slots', validate(mongoIdSchema('labId'), 'params'), getAvailableSlots);
router.get('/',           searchRateLimiter, validate(listLabsQuerySchema, 'query'),   listLabs);
router.get('/:id',        validate(mongoIdSchema('id'), 'params'), getLabById);

export default router;
