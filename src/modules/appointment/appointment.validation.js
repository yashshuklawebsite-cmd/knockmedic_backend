import Joi from 'joi';
import { CONSULTATION_MODES } from './appointment.model.js';

const objectId  = Joi.string().hex().length(24);
const dateKey   = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).message('date must be YYYY-MM-DD');
const timeOfDay = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).message('time must be HH:MM');

export const slotsQuerySchema = Joi.object({
  date: dateKey.required(),
});

const patientSchema = Joi.object({
  name:   Joi.string().trim().min(2).max(100).required(),
  age:    Joi.number().integer().min(0).max(120),
  gender: Joi.string().valid('male', 'female', 'other'),
  phone:  Joi.string().trim().pattern(/^\+?[0-9]{10,15}$/),
}).required();

export const createAppointmentSchema = Joi.object({
  doctorId:         objectId.required(),
  date:             dateKey.required(),
  startTime:        timeOfDay.required(),
  consultationMode: Joi.string().valid(...CONSULTATION_MODES).default('clinic'),
  paymentMethod:    Joi.string().valid('online', 'cash_on_clinic').default('online'),
  reason:           Joi.string().trim().max(500).allow(''),
  patient:          patientSchema,
  triageSessionId:  objectId, // optional: attach AI triage summary for the doctor
});

export const rescheduleSchema = Joi.object({
  date:      dateKey.required(),
  startTime: timeOfDay.required(),
});

export const historyQuerySchema = Joi.object({
  page:   Joi.number().integer().min(1).default(1),
  limit:  Joi.number().integer().min(1).max(50).default(20),
  status: Joi.string().valid('booked', 'confirmed', 'completed', 'cancelled', 'no-show'),
  filter: Joi.string().valid('upcoming', 'past', 'all').default('all'),
});

export const cancelSchema = Joi.object({
  reason: Joi.string().trim().max(300).allow(''),
});

// Doctor-side status transition (Phase 3 appointment management).
export const doctorAppointmentStatusSchema = Joi.object({
  action: Joi.string().valid('confirm', 'complete', 'no-show', 'cancel').required(),
  reason: Joi.string().trim().max(500).optional().allow(null, ''),
});
