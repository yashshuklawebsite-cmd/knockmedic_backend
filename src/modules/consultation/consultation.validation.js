import Joi from 'joi';
import { CONSULT_TYPES } from './consultation.model.js';

const objectId = Joi.string().hex().length(24);

export const createConsultationSchema = Joi.object({
  doctorId: objectId.required(),
  type:     Joi.string().valid(...CONSULT_TYPES).required(),

  // Scheduled date/slot required for chat + audio; forbidden for emergency.
  scheduledDate: Joi.date().iso().when('type', {
    is: Joi.valid('chat', 'audio'),
    then: Joi.required(),
    otherwise: Joi.optional().allow(null),
  }),
  scheduledSlot: Joi.string().trim().max(40).allow('', null),

  patient: Joi.object({
    name:  Joi.string().trim().max(100),
    phone: Joi.string().trim().pattern(/^\+?[0-9]{10,15}$/),
  }).optional(),
});

export const postMessageSchema = Joi.object({
  text: Joi.string().trim().min(1).max(2000).required(),
});

export const listConsultationsQuerySchema = Joi.object({
  page:   Joi.number().integer().min(1).default(1),
  limit:  Joi.number().integer().min(1).max(50).default(20),
  status: Joi.string().valid('pending', 'active', 'completed', 'cancelled'),
});
