import express from 'express';
import {
  startSession, getSession, endSession, listSessions,
  startDoctorSession, getDoctorSession, endDoctorSession,
} from './video.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';

const router = express.Router();

router.use(verifyJWT);

router.get('/', listSessions);

// Doctor-side (declared before the patient '/:appointmentId' param routes).
router.post('/doctor/:appointmentId/start', validate(mongoIdSchema('appointmentId'), 'params'), startDoctorSession);
router.post('/doctor/:appointmentId/end',   validate(mongoIdSchema('appointmentId'), 'params'), endDoctorSession);
router.get('/doctor/:appointmentId',        validate(mongoIdSchema('appointmentId'), 'params'), getDoctorSession);

router.post('/:appointmentId/start', validate(mongoIdSchema('appointmentId'), 'params'), startSession);
router.post('/:appointmentId/end',   validate(mongoIdSchema('appointmentId'), 'params'), endSession);
router.get('/:appointmentId',        validate(mongoIdSchema('appointmentId'), 'params'), getSession);

export default router;
