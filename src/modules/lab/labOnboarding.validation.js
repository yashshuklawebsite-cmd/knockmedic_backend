import Joi from 'joi';
import { LAB_TYPES, TEST_CATEGORIES } from './lab.model.js';

// Draft autosave is permissive so partial state can be resumed.
export const saveLabDraftSchema = Joi.object({
  data: Joi.object().unknown(true).default({}),
  lastStep: Joi.number().integer().min(0).max(10).default(0),
});

const testItemSchema = Joi.object({
  name:     Joi.string().trim().min(2).max(120).required(),
  category: Joi.string().valid(...TEST_CATEGORIES).default('Other'),
  price:    Joi.number().min(0).max(1000000).required(),
});

// Final submit — the strict gate. Mirrors the Lab model's required fields plus
// the profile data collected by the web onboarding form.
export const completeLabOnboardingSchema = Joi.object({
  labName:            Joi.string().trim().min(2).max(150).required(),
  ownerName:          Joi.string().trim().min(2).max(100).required(),
  labType:            Joi.string().valid(...LAB_TYPES).default('Diagnostic Lab'),
  registrationNumber: Joi.string().trim().min(3).max(50).required(),
  accreditations:     Joi.array().items(Joi.string().trim().max(60)).max(20).default([]),

  // Documents (already uploaded via /labs/onboarding/upload → Cloudinary URLs).
  idProofUrl: Joi.string().uri().optional().allow(null, ''),
  logoUrl:    Joi.string().uri().optional().allow(null, ''),

  phone:   Joi.string().trim().min(8).max(16).optional().allow(null, ''),
  email:   Joi.string().email().optional().allow(null, ''),
  website: Joi.string().uri().optional().allow(null, ''),

  address: Joi.object({
    line1:   Joi.string().trim().max(150).required(),
    line2:   Joi.string().trim().max(150).optional().allow(null, ''),
    city:    Joi.string().trim().max(80).required(),
    state:   Joi.string().trim().max(80).required(),
    pincode: Joi.string().trim().pattern(/^\d{6}$/).required().messages({
      'string.pattern.base': 'pincode must be a 6-digit number',
    }),
  }).required(),

  location: Joi.object({
    lat: Joi.number().min(-90).max(90).required(),
    lng: Joi.number().min(-180).max(180).required(),
  }).optional().allow(null),

  homeCollectionAvailable: Joi.boolean().default(false),
  homeCollectionCharge:    Joi.number().min(0).max(100000).default(0),

  timings: Joi.object({
    is24x7: Joi.boolean().default(false),
    open:   Joi.string().trim().max(10).default('07:00'),
    close:  Joi.string().trim().max(10).default('21:00'),
  }).default({ is24x7: false, open: '07:00', close: '21:00' }),

  // Initial test catalog — at least one test.
  tests: Joi.array().items(testItemSchema).min(1).required().messages({
    'array.min': 'Add at least one test to your catalog',
  }),

  agreedToTerms: Joi.boolean().valid(true).required().messages({
    'any.only': 'You must accept the terms to continue',
  }),
});
