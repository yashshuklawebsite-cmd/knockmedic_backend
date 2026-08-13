import express from 'express';
import {
  listDoctors,
  getSpecializations,
  getNearbyDoctors,
  getDoctorById,
  addDoctorReview,
} from './doctor.controller.js';
import {
  getMyDoctor,
  getOnboardingDraft,
  saveOnboardingDraft,
  uploadDoctorDoc,
  completeOnboarding,
} from './doctorOnboarding.controller.js';
import {
  updateMyDoctor,
  getDoctorAffiliations,
  acceptHospitalAffiliation,
  rejectHospitalAffiliation,
  redeemHospitalAffiliationToken,
} from './doctorProfile.controller.js';
import { updateDoctorProfileSchema } from './doctorProfile.validation.js';
import { getDoctorDashboard } from './doctorDashboard.controller.js';
import { getDoctorWallet, requestWithdrawal, getVaultLedger, getVaultWithdrawals, updateVaultBank } from './doctorWallet.controller.js';
import { getAvailability, updateAvailability } from './doctorAvailability.controller.js';
import { withdrawSchema, bankSchema, vaultWithdrawSchema } from './doctorWallet.validation.js';
import { availabilitySchema } from './doctorAvailability.validation.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { searchRateLimiter, uploadRateLimiter, authRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { doctorDocUpload, ensureUploadsConfigured } from '../../config/cloudinary.js';
import { listDoctorsQuerySchema, nearbyDoctorsQuerySchema, reviewSchema } from './doctor.validation.js';
import { saveDraftSchema, completeOnboardingSchema } from './doctorOnboarding.validation.js';

const router = express.Router();

// -- Public Unauthenticated Routes (For Landing Page & Public Search) --
router.get('/public', searchRateLimiter, validate(listDoctorsQuerySchema, 'query'), listDoctors);
router.get('/public/specializations', getSpecializations);

// All other doctor routes require an authenticated user.
router.use(verifyJWT);

// -- Self-service onboarding (declared BEFORE '/:id' so they aren't swallowed) --
router.get('/me', getMyDoctor);
router.patch('/me', validate(updateDoctorProfileSchema), updateMyDoctor);
router.get('/dashboard', getDoctorDashboard);
router.get('/wallet', getDoctorWallet);
router.post('/wallet/withdraw', validate(withdrawSchema), requestWithdrawal);

// -- Hospital Affiliations (PRD Section 7.3) --
router.get('/affiliations', getDoctorAffiliations);
router.post('/affiliations/redeem', redeemHospitalAffiliationToken);
router.post('/affiliations/:hospitalId/accept', acceptHospitalAffiliation);
router.post('/affiliations/:hospitalId/reject', rejectHospitalAffiliation);

// -- Vault (full withdrawal/ledger/bank/invoice; declared before '/:id') --
router.get('/vault', getDoctorWallet);
router.get('/vault/ledger', getVaultLedger);
router.get('/vault/withdrawals', getVaultWithdrawals);
router.put('/vault/bank', validate(bankSchema), updateVaultBank);
router.post('/vault/withdraw', validate(vaultWithdrawSchema), requestWithdrawal);
router.get('/availability', getAvailability);
router.patch('/availability', validate(availabilitySchema), updateAvailability);
router.get('/onboarding/draft', getOnboardingDraft);
router.put('/onboarding/draft', validate(saveDraftSchema), saveOnboardingDraft);
router.post('/onboarding/upload',
  uploadRateLimiter,
  ensureUploadsConfigured,
  doctorDocUpload.single('file'),
  uploadDoctorDoc,
);
router.post('/onboarding/complete',
  authRateLimiter,
  validate(completeOnboardingSchema),
  completeOnboarding,
);

// NOTE: static paths are declared BEFORE the '/:id' param route so they
// aren't swallowed by it.
router.get('/specializations', getSpecializations);
router.get('/nearby',  searchRateLimiter, validate(nearbyDoctorsQuerySchema, 'query'), getNearbyDoctors);
router.get('/',        searchRateLimiter, validate(listDoctorsQuerySchema, 'query'),   listDoctors);
router.get('/:id',     validate(mongoIdSchema('id'), 'params'), getDoctorById);

// Submit (or update) a review for a doctor.
router.post('/:id/reviews', validate(mongoIdSchema('id'), 'params'), validate(reviewSchema), addDoctorReview);

export default router;
