import Joi from 'joi';
import { SPECIALIZATIONS } from '../doctor/doctor.model.js';
import { TEST_CATEGORIES } from '../lab/lab.model.js';

export const firebaseAuthSchema = Joi.object({
  idToken:  Joi.string().required().messages({
    'any.required': 'Firebase idToken is required',
    'string.base':  'idToken must be a string',
  }),
  fcmToken: Joi.string().optional().allow(null, ''),
});

export const refreshSchema = Joi.object({
  refreshToken: Joi.string().required().messages({
    'any.required': 'Refresh token is required',
  }),
});

export const logoutSchema = Joi.object({
  refreshToken: Joi.string().optional().allow(null, ''),
});

// ─── Provider signup (doctor / lab) ──────────────────────────────────────────
// Both run AFTER Firebase auth: the caller already has a User account + JWT.
// email/phone are optional here — the controller falls back to the values on
// the authenticated User (e.g. phone-only OTP signups have no email in body).

export const signupDoctorSchema = Joi.object({
  fullName:       Joi.string().trim().min(2).max(100).required(),
  specialization: Joi.string().valid(...SPECIALIZATIONS).required(),
  medicalRegistrationNumber: Joi.string().trim().min(3).max(50).required(),
  issuingCouncil: Joi.string().trim().min(2).max(120).required(),
  experienceYears: Joi.number().integer().min(0).max(60).required(),
  clinicAffiliation: Joi.string().trim().max(150).optional().allow(null, ''), // optional per spec
  idProofUrl:      Joi.string().uri().optional().allow(null, ''),  // Cloudinary URL
  profilePhotoUrl: Joi.string().uri().optional().allow(null, ''),  // Cloudinary URL
  email: Joi.string().email().optional().allow(null, ''),
  phone: Joi.string().trim().min(8).max(16).optional().allow(null, ''),
});

export const signupLabSchema = Joi.object({
  labName:       Joi.string().trim().min(2).max(150).required(),
  ownerName:     Joi.string().trim().min(2).max(100).required(),
  licenceNumber: Joi.string().trim().min(3).max(50).required(),
  address: Joi.object({
    line1:   Joi.string().trim().max(150).required(),
    line2:   Joi.string().trim().max(150).optional().allow(null, ''),
    city:    Joi.string().trim().max(80).required(),
    state:   Joi.string().trim().max(80).required(),
    pincode: Joi.string().trim().pattern(/^\d{6}$/).required().messages({
      'string.pattern.base': 'pincode must be a 6-digit number',
    }),
  }).required(),
  testCategories: Joi.array().items(Joi.string().valid(...TEST_CATEGORIES)).min(1).required(),
  idProofUrl:  Joi.string().uri().optional().allow(null, ''), // Cloudinary URL
  labPhotoUrl: Joi.string().uri().optional().allow(null, ''), // Cloudinary URL
  email: Joi.string().email().optional().allow(null, ''),
  phone: Joi.string().trim().min(8).max(16).optional().allow(null, ''),
});

// PATCH /auth/verify/:userId — admin decision (future real flow; MVP auto-calls
// the same logic internally at signup)
export const verifyProviderSchema = Joi.object({
  status: Joi.string().valid('verified', 'rejected').required(),
  rejectionReason: Joi.string().trim().max(500).when('status', {
    is: 'rejected',
    then: Joi.required(),
    otherwise: Joi.optional().allow(null, ''),
  }),
});
