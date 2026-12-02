import Joi from 'joi';
import { TEST_CATEGORIES, LAB_DAYS } from './lab.model.js';
import { BOOKING_TYPES } from './labBooking.model.js';

const objectId = Joi.string().hex().length(24);
const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };

export const labAvailabilitySchema = Joi.object({
  weeklySchedule: Joi.array().length(7).items(Joi.object({
    day:       Joi.string().valid(...LAB_DAYS).required(),
    isOpen:    Joi.boolean().required(),
    openTime:  Joi.string().pattern(/^\d{2}:\d{2}$/).required(),
    closeTime: Joi.string().pattern(/^\d{2}:\d{2}$/).required(),
  })).required(),
  slotDurationMinutes: Joi.number().integer().min(15).max(240).required(),
  maxBookingsPerSlot:  Joi.number().integer().min(1).max(100).required(),
  advanceBookingDays:  Joi.number().integer().min(1).max(90).required(),
  blockedDates: Joi.array().max(120).items(Joi.object({
    date:   Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required(),
    reason: Joi.string().trim().max(120).allow('', null),
  })).default([]),
}).custom((val, helpers) => {
  for (const d of val.weeklySchedule) {
    if (d.isOpen && !(toMin(d.closeTime) > toMin(d.openTime))) {
      return helpers.message(`${d.day}: close time must be after open time`);
    }
  }
  return val;
}, 'availability');

// ── Browse ──────────────────────────────────────────────────────────────────
export const listLabsQuerySchema = Joi.object({
  page:           Joi.number().integer().min(1).default(1),
  limit:          Joi.number().integer().min(1).max(50).default(20),
  search:         Joi.string().trim().max(100).allow(''),
  city:           Joi.string().trim().max(100),
  category:       Joi.string().valid(...TEST_CATEGORIES),
  homeCollection: Joi.boolean(),
  sort:           Joi.string().valid('rating', 'name', 'newest').default('rating'),
});

export const nearbyLabsQuerySchema = Joi.object({
  longitude:      Joi.number().min(-180).max(180).required(),
  latitude:       Joi.number().min(-90).max(90).required(),
  maxDistance:    Joi.number().min(100).max(100000).default(10000),
  homeCollection: Joi.boolean(),
  page:           Joi.number().integer().min(1).default(1),
  limit:          Joi.number().integer().min(1).max(50).default(20),
});

// ── Bookings ────────────────────────────────────────────────────────────────
export const createBookingSchema = Joi.object({
  labId:         objectId.required(),
  testIds:       Joi.array().items(objectId).min(1).max(20).required(),
  bookingType:   Joi.string().valid(...BOOKING_TYPES).required(),
  paymentMethod: Joi.string().valid('online', 'cash_on_service').default('online'),
  scheduledDate: Joi.date().iso().required(),
  scheduledSlot: Joi.string().trim().max(40),

  // Address is required only for home collection.
  collectionAddress: Joi.object({
    line1:   Joi.string().trim().max(200).required(),
    city:    Joi.string().trim().max(100).required(),
    state:   Joi.string().trim().max(100).allow(''),
    pincode: Joi.string().trim().pattern(/^\d{6}$/).required(),
    // Optional precise pin (from the map picker); nullable when skipped.
    lat:     Joi.number().min(-90).max(90).allow(null),
    lng:     Joi.number().min(-180).max(180).allow(null),
  }).when('bookingType', {
    is: 'home-collection',
    then: Joi.required(),
    otherwise: Joi.forbidden(),
  }),

  patient: Joi.object({
    name:   Joi.string().trim().min(2).max(100).required(),
    age:    Joi.number().integer().min(0).max(120),
    gender: Joi.string().valid('male', 'female', 'other'),
    phone:  Joi.string().trim().pattern(/^\+?[0-9]{10,15}$/),
  }).required(),
});

export const bookingHistoryQuerySchema = Joi.object({
  page:   Joi.number().integer().min(1).default(1),
  limit:  Joi.number().integer().min(1).max(50).default(20),
  status: Joi.string().trim().max(30),
});

export const cancelBookingSchema = Joi.object({
  reason: Joi.string().trim().max(300).allow(''),
});

// Lab-owner booking status transition (Phase 3 bookings management).
export const bookingStatusSchema = Joi.object({
  action: Joi.string().valid('confirm', 'collect', 'process', 'ready', 'complete', 'cancel').required(),
  reason: Joi.string().trim().max(500).optional().allow(null, ''),
});

// Lab test catalog entry (Phase 4 catalog management). Frontend sends the full test.
export const catalogTestSchema = Joi.object({
  name:            Joi.string().trim().min(1).max(120).required(),
  code:            Joi.string().trim().max(50).allow('', null),
  category:        Joi.string().valid(...TEST_CATEGORIES).default('Other'),
  description:     Joi.string().trim().max(500).allow('', null),
  price:           Joi.number().min(0).required(),
  discountedPrice: Joi.number().min(0).less(Joi.ref('price')).optional().allow(null).messages({
    'number.less': 'Discounted price must be less than price',
  }),
  sampleType:      Joi.string().trim().max(50).default('Blood'),
  fastingRequired: Joi.boolean().default(false),
  reportTimeHours: Joi.number().min(0).max(720).default(24),
  homeCollectionAvailable: Joi.boolean().default(true),
  homeCollectionFee: Joi.number().min(0).max(100000).allow(null).default(0),
  isActive:        Joi.boolean().default(true),
});
