import Joi from 'joi';
import { SPECIALIZATIONS } from '../doctor/doctor.validation.js';

export const matchQuerySchema = Joi.object({
  longitude:      Joi.number().min(-180).max(180),
  latitude:       Joi.number().min(-90).max(90),
  specialization: Joi.string().valid(...SPECIALIZATIONS),
  language:       Joi.string().trim().max(40),
  mode:           Joi.string().valid('clinic', 'video', 'emergency'),
  maxFee:         Joi.number().min(0),
  maxDistance:    Joi.number().min(100).max(100000).default(20000),
  limit:          Joi.number().integer().min(1).max(30).default(10),
}).and('longitude', 'latitude'); // both or neither
