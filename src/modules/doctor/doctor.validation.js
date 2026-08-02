import Joi from 'joi';

// Kept in sync with the enum in doctor.model.js
export const SPECIALIZATIONS = [
  'General Physician', 'Cardiologist', 'Dermatologist', 'Neurologist',
  'Orthopedist', 'Pediatrician', 'Psychiatrist', 'Gynecologist',
  'Ophthalmologist', 'ENT Specialist', 'Urologist', 'Oncologist',
  'Endocrinologist', 'Pulmonologist', 'Gastroenterologist', 'Nephrologist',
  'Radiologist', 'Anesthesiologist', 'Surgeon', 'Emergency Medicine', 'Other',
];

export const listDoctorsQuerySchema = Joi.object({
  page:           Joi.number().integer().min(1).default(1),
  limit:          Joi.number().integer().min(1).max(50).default(20),
  search:         Joi.string().trim().max(100).allow('').optional(),
  // allow('') so an empty filter chip doesn't cause a 400
  specialization: Joi.string().valid(...SPECIALIZATIONS, '').optional(),
  city:           Joi.string().trim().max(100).optional(),
  mode:           Joi.string().valid('clinic', 'video', 'emergency').optional(),
  minRating:      Joi.number().min(0).max(5).optional(),
  maxFee:         Joi.number().min(0).optional(),
  sort:           Joi.string().valid('rating', 'experience', 'fees', 'newest').default('rating'),
});

export const reviewSchema = Joi.object({
  rating:  Joi.number().integer().min(1).max(5).required().messages({
    'any.required': 'Please select a star rating',
    'number.min':   'Rating must be between 1 and 5',
    'number.max':   'Rating must be between 1 and 5',
  }),
  comment: Joi.string().trim().max(500).allow('', null).optional(),
});

export const nearbyDoctorsQuerySchema = Joi.object({
  longitude:      Joi.number().min(-180).max(180).required(),
  latitude:       Joi.number().min(-90).max(90).required(),
  maxDistance:    Joi.number().min(100).max(100000).default(10000),
  specialization: Joi.string().valid(...SPECIALIZATIONS, '').optional(),
  page:           Joi.number().integer().min(1).default(1),
  limit:          Joi.number().integer().min(1).max(50).default(20),
});