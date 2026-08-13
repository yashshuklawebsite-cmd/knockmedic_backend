import Joi from 'joi';
import { AMBULANCE_TYPES } from './ambulanceProvider.model.js';
import { EMERGENCY_TYPES } from './ambulanceRequest.model.js';

const coordPair = {
  longitude: Joi.number().min(-180).max(180),
  latitude:  Joi.number().min(-90).max(90),
};

export const nearbyProvidersQuerySchema = Joi.object({
  ...coordPair,
  lng:         Joi.number().min(-180).max(180),
  lat:         Joi.number().min(-90).max(90),
  maxDistance: Joi.number().min(100).max(500000).default(50000),
  type:        Joi.string().valid(...AMBULANCE_TYPES),
  hospitalId:  Joi.string().trim(),
  limit:       Joi.number().integer().min(1).max(100).default(50),
});

export const createRequestSchema = Joi.object({
  pickup: Joi.object({
    longitude: Joi.number().min(-180).max(180).required(),
    latitude:  Joi.number().min(-90).max(90).required(),
    address:   Joi.string().trim().max(300).default('Current Location'),
  }).required(),

  drop: Joi.object({
    longitude: Joi.number().min(-180).max(180),
    latitude:  Joi.number().min(-90).max(90),
    address:   Joi.string().trim().max(300),
  }),

  type:          Joi.string().valid(...AMBULANCE_TYPES),
  hospitalId:    Joi.string().trim(),
  emergencyType: Joi.string().valid(...EMERGENCY_TYPES).default('Medical'),

  patient: Joi.object({
    name:  Joi.string().trim().min(2).max(100).required(),
    phone: Joi.string().trim().pattern(/^\+?[0-9]{10,15}$/).required(),
    notes: Joi.string().trim().max(300).allow(''),
  }).required(),
});

export const requestHistoryQuerySchema = Joi.object({
  page:   Joi.number().integer().min(1).default(1),
  limit:  Joi.number().integer().min(1).max(50).default(20),
  status: Joi.string().trim().max(30),
});

export const cancelRequestSchema = Joi.object({
  reason: Joi.string().trim().max(300).allow(''),
});
