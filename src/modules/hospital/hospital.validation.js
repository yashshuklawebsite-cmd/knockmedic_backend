import Joi from 'joi';
import { HOSPITAL_TYPES } from './hospital.model.js';
import { WARD_TYPES } from './bedWard.model.js';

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
  longitude:   Joi.number().min(-180).max(180),
  latitude:    Joi.number().min(-90).max(90),
  lng:         Joi.number().min(-180).max(180),
  lat:         Joi.number().min(-90).max(90),
  radius:      Joi.number().min(0.5).max(500).default(10), // km
  maxDistance: Joi.number().min(100).max(500000),          // metres
  search:      Joi.string().trim().max(100).allow(''),
  specialty:   Joi.string().trim().max(100).allow(''),
  type:        Joi.string().allow(''),
  emergency:   Joi.boolean(),
  page:        Joi.number().integer().min(1).default(1),
  limit:       Joi.number().integer().min(1).max(200).default(50),
});

export const onboardingSchema = Joi.object({
  name:          Joi.string().trim().min(2).max(150).required(),
  type:          Joi.string().valid(...HOSPITAL_TYPES).required(),
  contactPerson: Joi.string().trim().max(100).required(),
  phone:         Joi.string().trim().pattern(/^[0-9+\-\s]{8,15}$/).required(),
  email:         Joi.string().trim().email().required(),
  website:       Joi.string().trim().uri().allow('', null),
  description:   Joi.string().max(2000).allow('', null),

  address: Joi.object({
    line1:   Joi.string().trim().required(),
    line2:   Joi.string().trim().allow('', null),
    city:    Joi.string().trim().required(),
    state:   Joi.string().trim().required(),
    pincode: Joi.string().trim().pattern(/^[0-9]{6}$/).required(),
  }).required(),

  location: Joi.object({
    type: Joi.string().valid('Point').default('Point'),
    coordinates: Joi.array()
      .ordered(
        Joi.number().min(-180).max(180).required(), // Longitude
        Joi.number().min(-90).max(90).required()    // Latitude
      )
      .length(2)
      .default([0, 0]),
  }).optional(),

  bedCount:           Joi.number().integer().min(0).default(0),
  icuBeds:            Joi.number().integer().min(0).default(0),
  ambulanceCount:     Joi.number().integer().min(0).default(0),
  emergencyAvailable: Joi.boolean().default(false),
  ambulanceAvailable: Joi.boolean().default(false),
  offersLabServices:  Joi.boolean().default(false),
  labServices:        Joi.array().items(Joi.string().trim()).default([]),

  timings: Joi.object({
    is24x7: Joi.boolean().default(false),
    open:   Joi.string().allow('', null),
    close:  Joi.string().allow('', null),
  }).optional(),

  specialties: Joi.array().items(Joi.string().trim()).default([]),
  facilities:  Joi.array().items(Joi.string().trim()).default([]),
  logo:        Joi.string().trim().allow('', null),
  images:      Joi.array().items(Joi.string().trim()).default([]),

  documents: Joi.object({
    registrationCertificate:      Joi.string().trim().allow('', null),
    pan:                          Joi.string().trim().allow('', null),
    gst:                          Joi.string().trim().allow('', null),
    clinicalEstablishmentLicense: Joi.string().trim().allow('', null),
  }).optional(),
  registrationNumber: Joi.string().trim().allow('', null),
});

export const draftSchema = Joi.object({
  name:          Joi.string().trim().min(2).max(150).allow('', null),
  type:          Joi.string().valid(...HOSPITAL_TYPES).allow('', null),
  contactPerson: Joi.string().trim().max(100).allow('', null),
  phone:         Joi.string().trim().allow('', null),
  email:         Joi.string().trim().allow('', null),
  website:       Joi.string().trim().allow('', null),
  description:   Joi.string().max(2000).allow('', null),

  address: Joi.object({
    line1:   Joi.string().trim().allow('', null),
    line2:   Joi.string().trim().allow('', null),
    city:    Joi.string().trim().allow('', null),
    state:   Joi.string().trim().allow('', null),
    pincode: Joi.string().trim().allow('', null),
  }).optional(),

  location: Joi.object({
    type: Joi.string().valid('Point').default('Point'),
    coordinates: Joi.array()
      .ordered(
        Joi.number().min(-180).max(180),
        Joi.number().min(-90).max(90)
      )
      .length(2),
  }).optional(),

  bedCount:           Joi.number().integer().min(0),
  icuBeds:            Joi.number().integer().min(0),
  ambulanceCount:     Joi.number().integer().min(0),
  emergencyAvailable: Joi.boolean(),
  ambulanceAvailable: Joi.boolean(),
  offersLabServices:  Joi.boolean(),
  labServices:        Joi.array().items(Joi.string().trim()),

  timings: Joi.object({
    is24x7: Joi.boolean(),
    open:   Joi.string().allow('', null),
    close:  Joi.string().allow('', null),
  }).optional(),

  specialties: Joi.array().items(Joi.string().trim()),
  facilities:  Joi.array().items(Joi.string().trim()),
  logo:        Joi.string().trim().allow('', null),
  images:      Joi.array().items(Joi.string().trim()),

  documents: Joi.object({
    registrationCertificate:      Joi.string().trim().allow('', null),
    pan:                          Joi.string().trim().allow('', null),
    gst:                          Joi.string().trim().allow('', null),
    clinicalEstablishmentLicense: Joi.string().trim().allow('', null),
  }).optional(),
  registrationNumber: Joi.string().trim().allow('', null),
}).unknown(true);

export const profileUpdateSchema = Joi.object({
  name:           Joi.string().trim().min(2).max(150).allow('', null),
  type:           Joi.string().valid(...HOSPITAL_TYPES).allow('', null),
  contactPerson:  Joi.string().trim().max(100).allow('', null),
  phone:          Joi.string().trim().allow('', null),
  alternatePhone: Joi.string().trim().allow('', null),
  email:          Joi.string().trim().allow('', null),
  website:        Joi.string().trim().allow('', null),
  description:    Joi.string().max(2000).allow('', null),

  address: Joi.object({
    line1:   Joi.string().trim().allow('', null),
    line2:   Joi.string().trim().allow('', null),
    city:    Joi.string().trim().allow('', null),
    state:   Joi.string().trim().allow('', null),
    pincode: Joi.string().trim().allow('', null),
  }).optional(),

  location: Joi.object({
    type: Joi.string().valid('Point').default('Point'),
    coordinates: Joi.array()
      .ordered(
        Joi.number().min(-180).max(180),
        Joi.number().min(-90).max(90)
      )
      .length(2),
  }).optional(),

  bedCount:           Joi.number().integer().min(0),
  icuBeds:            Joi.number().integer().min(0),
  ambulanceCount:     Joi.number().integer().min(0),
  emergencyAvailable: Joi.boolean(),
  ambulanceAvailable: Joi.boolean(),
  offersLabServices:  Joi.boolean(),
  labServices:        Joi.array().items(Joi.string().trim()),

  timings: Joi.object({
    is24x7: Joi.boolean(),
    open:   Joi.string().allow('', null),
    close:  Joi.string().allow('', null),
  }).optional(),

  specialties: Joi.array().items(Joi.string().trim()),
  facilities:  Joi.array().items(Joi.string().trim()),
  logo:        Joi.string().trim().allow('', null),
  images:      Joi.array().items(Joi.string().trim()),

  documents: Joi.object({
    registrationCertificate:      Joi.string().trim().allow('', null),
    pan:                          Joi.string().trim().allow('', null),
    gst:                          Joi.string().trim().allow('', null),
    clinicalEstablishmentLicense: Joi.string().trim().allow('', null),
  }).optional(),
  registrationNumber: Joi.string().trim().allow('', null),
}).unknown(true);

// ─── Bed Management Schemas ───────────────────────────────────────────────────

export const createBedWardSchema = Joi.object({
  wardType:    Joi.string().valid(...WARD_TYPES).required(),
  totalBeds:   Joi.number().integer().min(0).required(),
  pricePerBed: Joi.number().min(0).required(),
  available:   Joi.number().integer().min(0).default(0),
  occupied:    Joi.number().integer().min(0).default(0),
  maintenance: Joi.number().integer().min(0).default(0),
});

export const updateBedWardSchema = Joi.object({
  wardType:    Joi.string().valid(...WARD_TYPES),
  totalBeds:   Joi.number().integer().min(0),
  pricePerBed: Joi.number().min(0),
  available:   Joi.number().integer().min(0),
  occupied:    Joi.number().integer().min(0),
  maintenance: Joi.number().integer().min(0),
}).min(1); // at least one field must be provided

export const bedChangeLogQuerySchema = Joi.object({
  page:     Joi.number().integer().min(1).default(1),
  limit:    Joi.number().integer().min(1).max(100).default(20),
  wardType: Joi.string().valid(...WARD_TYPES),
  from:     Joi.date().iso(),
  to:       Joi.date().iso(),
});

// ─── Bed Booking / Assignment Schemas ─────────────────────────────────────────

export const assignBedSchema = Joi.object({
  wardId:       Joi.string().hex().length(24).required(),
  patientId:    Joi.string().hex().length(24).allow(null, ''),
  patientName:  Joi.string().trim().min(1).max(150),
  patientPhone: Joi.string().trim().max(20).allow(null, ''),
  patientNotes: Joi.string().trim().max(500).allow(null, ''),
}).custom((value, helpers) => {
  // Must provide either patientId or patientName
  if (!value.patientId && !value.patientName) {
    return helpers.error('any.custom', {
      message: 'Either patientId (existing patient) or patientName (walk-in) is required',
    });
  }
  return value;
});

export const releaseBedSchema = Joi.object({
  assignmentId: Joi.string().hex().length(24).required(),
  releaseNotes: Joi.string().trim().max(500).allow(null, ''),
});

