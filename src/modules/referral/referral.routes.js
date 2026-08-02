import express from 'express';
import {
  createReferral, listDoctorReferrals, searchTargets,
  listSent, listReceived, respondToReferral,
} from './referral.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { createReferralSchema, respondReferralSchema } from './referral.validation.js';

const router = express.Router();
router.use(verifyJWT);

router.post('/doctor', validate(createReferralSchema), createReferral);
router.get('/doctor', listDoctorReferrals);
router.get('/doctor/search-targets', searchTargets);
router.get('/doctor/sent', listSent);
router.get('/doctor/received', listReceived);
router.patch('/doctor/:id/respond', validate(respondReferralSchema), respondToReferral);

export default router;
