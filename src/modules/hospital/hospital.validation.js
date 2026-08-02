import Joi from 'joi';
import { HOSPITAL_TYPES } from './hospital.model.js';

export const listHospitalsQuerySchema = Joi.object({
  page:      Joi.number().integer().min(1).default(1),
  limit:     Joi.number().integer().min(1).max(50).default(20),
  search:    Joi.string().trim().max(100).allow(''),
  type:      Joi.string().valid(...HOSPITAL_TYPES),
  city:      Joi.string().trim().max(100),
  specialty: Joi.string().trim().max(100),
  emergency: Joi.boolean(),
  minRating: Joi.number().min(0).max(5),
  sort:      Joi.string().valid('rating', 'beds', 'name', 'newest').default('rating'),
});

export const nearbyHospitalsQuerySchema = Joi.object({
  longitude:   Joi.number().min(-180).max(180).required(),
  latitude:    Joi.number().min(-90).max(90).required(),
  maxDistance: Joi.number().min(100).max(100000).default(10000), // metres
  type:        Joi.string().valid(...HOSPITAL_TYPES),
  emergency:   Joi.boolean(),
  page:        Joi.number().integer().min(1).default(1),
  limit:       Joi.number().integer().min(1).max(50).default(20),
});
