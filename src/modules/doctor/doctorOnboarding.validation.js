import Joi from 'joi';
import { SPECIALIZATIONS } from './doctor.model.js';

// Draft autosave is intentionally permissive — it stores whatever partial form
// state exists so the doctor can resume. We only cap sizes to avoid abuse.
export const saveDraftSchema = Joi.object({
  data: Joi.object().unknown(true).default({}),
  lastStep: Joi.number().integer().min(0).max(10).default(0),
});

// Final submit — this is the strict gate. Mirrors the Doctor model's required
// fields plus the extra profile data collected by the web onboarding form.
export const completeOnboardingSchema = Joi.object({
  fullName:       Joi.string().trim().min(2).max(100).required(),
  specialization: Joi.string().valid(...SPECIALIZATIONS).required(),
  medicalRegistrationNumber: Joi.string().trim().min(3).max(50).required(),
  issuingCouncil: Joi.string().trim().min(2).max(120).required(),
  experienceYears: Joi.number().integer().min(0).max(60).required(),
  qualifications: Joi.array().items(Joi.string().trim().max(60)).max(20).default([]),

  // Documents (already uploaded via /doctors/onboarding/upload → Cloudinary URLs).
  registrationDocumentUrl: Joi.string().uri().optional().allow(null, ''),
  idProofUrl:              Joi.string().uri().optional().allow(null, ''),
  profilePhotoUrl:         Joi.string().uri().optional().allow(null, ''),

  // Practice details.
  clinicAffiliation: Joi.string().trim().max(150).optional().allow(null, ''),
  consultationFee:   Joi.number().min(0).max(1000000).default(0),
  clinicAddress: Joi.object({
    line1:   Joi.string().trim().max(150).optional().allow(null, ''),
    line2:   Joi.string().trim().max(150).optional().allow(null, ''),
    city:    Joi.string().trim().max(80).optional().allow(null, ''),
    state:   Joi.string().trim().max(80).optional().allow(null, ''),
    pincode: Joi.string().trim().pattern(/^\d{6}$/).optional().allow(null, '').messages({
      'string.pattern.base': 'pincode must be a 6-digit number',
    }),
  }).optional(),
  // [longitude, latitude] captured from the map pin (optional).
  location: Joi.object({
    lat: Joi.number().min(-90).max(90).required(),
    lng: Joi.number().min(-180).max(180).required(),
  }).optional().allow(null),

  // Minimal availability preset (full weekly editor is a later phase).
  availabilityPreset: Joi.string()
    .valid('weekdays_9_6', 'weekdays_10_7', 'all_week_9_6', 'custom_later')
    .default('weekdays_9_6'),

  // Terms acceptance (plain checkbox — no e-sign vendor this phase).
  agreedToTerms: Joi.boolean().valid(true).required().messages({
    'any.only': 'You must accept the terms to continue',
  }),

  email: Joi.string().email().optional().allow(null, ''),
  phone: Joi.string().trim().min(8).max(16).optional().allow(null, ''),
});
