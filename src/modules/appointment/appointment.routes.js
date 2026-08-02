import express from 'express';
import {
  getDoctorSlots, bookAppointment, getUpcoming, getAppointments,
  getAppointmentById, cancelAppointment, rescheduleAppointment,
  releaseAppointmentHold,
} from './appointment.controller.js';
import {
  getDoctorAppointments, updateDoctorAppointmentStatus,
} from './doctorAppointments.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import {
  slotsQuerySchema, createAppointmentSchema, rescheduleSchema,
  historyQuerySchema, cancelSchema, doctorAppointmentStatusSchema,
} from './appointment.validation.js';

const router = express.Router();

router.use(verifyJWT);

// Slot availability for a doctor
router.get('/doctors/:doctorId/slots', validate(mongoIdSchema('doctorId'), 'params'), validate(slotsQuerySchema, 'query'), getDoctorSlots);

// Static paths before '/:id'
router.post('/',         validate(createAppointmentSchema), bookAppointment);
router.get('/upcoming',  getUpcoming);
router.get('/',          validate(historyQuerySchema, 'query'), getAppointments);

// Doctor-side appointment management (caller is the doctor).
router.get('/doctor', getDoctorAppointments);
router.patch('/doctor/:id/status', validate(mongoIdSchema('id'), 'params'), validate(doctorAppointmentStatusSchema), updateDoctorAppointmentStatus);

router.get('/:id',                 validate(mongoIdSchema('id'), 'params'), getAppointmentById);
router.patch('/:id/release',       validate(mongoIdSchema('id'), 'params'), releaseAppointmentHold);
router.patch('/:id/cancel',        validate(mongoIdSchema('id'), 'params'), validate(cancelSchema), cancelAppointment);
router.patch('/:id/reschedule',    validate(mongoIdSchema('id'), 'params'), validate(rescheduleSchema), rescheduleAppointment);

export default router;
