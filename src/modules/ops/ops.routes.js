import express from 'express';
import {
  listPendingOpsHospitals,
  listOpsHospitals,
  getOpsHospitalById,
  approveHospital,
  rejectHospital,
  requestHospitalChanges,
} from './ops.controller.js';
import { verifyJWT, requireRole } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';

const router = express.Router();

// All ops routes require valid JWT + admin or ops role
router.use(verifyJWT);
router.use(requireRole('admin', 'ops'));

// Queue Endpoints (PRD Section 7.11 & 8)
router.get('/hospitals/pending', listPendingOpsHospitals);
router.get('/hospitals', listOpsHospitals);
router.get('/hospitals/:id', validate(mongoIdSchema('id'), 'params'), getOpsHospitalById);

// Approve (Fresh onboarding or PendingChanges merge)
router.patch('/hospitals/:id/approve', validate(mongoIdSchema('id'), 'params'), approveHospital);
router.post('/hospitals/:id/approve', validate(mongoIdSchema('id'), 'params'), approveHospital);

// Reject (Fresh onboarding or PendingChanges discard)
router.patch('/hospitals/:id/reject', validate(mongoIdSchema('id'), 'params'), rejectHospital);
router.post('/hospitals/:id/reject', validate(mongoIdSchema('id'), 'params'), rejectHospital);

// Request Changes (Fresh onboarding)
router.patch('/hospitals/:id/request-changes', validate(mongoIdSchema('id'), 'params'), requestHospitalChanges);
router.post('/hospitals/:id/request-changes', validate(mongoIdSchema('id'), 'params'), requestHospitalChanges);

export default router;
