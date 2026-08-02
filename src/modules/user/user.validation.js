import Joi from 'joi';

export const updateProfileSchema = Joi.object({
  name:        Joi.string().trim().min(2).max(100),
  email:       Joi.string().trim().lowercase().email().allow(null, ''),
  phone:       Joi.string().trim().pattern(/^\+?[0-9]{10,15}$/).allow(null, '').messages({
    'string.pattern.base': 'Phone must be 10–15 digits (optionally prefixed with +)',
  }),
  dateOfBirth: Joi.date().max('now').iso(),
  gender:      Joi.string().valid('male', 'female', 'other'),
  fcmToken:    Joi.string().allow(null, ''),
});

export const addressSchema = Joi.object({
  label:     Joi.string().valid('home', 'work', 'other').default('home'),
  street:    Joi.string().trim().max(200),
  city:      Joi.string().trim().max(100).required(),
  state:     Joi.string().trim().max(100).required(),
  country:   Joi.string().trim().max(100).default('India'),
  pincode:   Joi.string().trim().pattern(/^\d{6}$/).messages({
    'string.pattern.base': 'Pincode must be a 6-digit number',
  }),
  isDefault: Joi.boolean().default(false),
});

export const emergencyContactSchema = Joi.object({
  name:         Joi.string().trim().min(2).max(100).required(),
  relationship: Joi.string().trim().max(50),
  phone:        Joi.string().trim().pattern(/^\+?[0-9]{10,15}$/).required().messages({
    'string.pattern.base': 'Phone number must be 10-15 digits',
  }),
});

export const medicalInfoSchema = Joi.object({
  bloodGroup:      Joi.string().valid('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'),
  allergies:       Joi.array().items(Joi.string().trim().max(100)).max(20),
  chronicDiseases: Joi.array().items(Joi.string().trim().max(100)).max(20),
  currentMeds:     Joi.array().items(Joi.string().trim().max(100)).max(30),
  height:          Joi.number().min(30).max(300),  // cm
  weight:          Joi.number().min(1).max(500),   // kg
});

export const locationSchema = Joi.object({
  latitude:  Joi.number().min(-90).max(90).required(),
  longitude: Joi.number().min(-180).max(180).required(),
});

export const avatarSchema = Joi.object({
  avatarUrl: Joi.string().uri().required(),
});
