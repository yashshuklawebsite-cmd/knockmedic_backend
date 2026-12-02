import Joi from 'joi';
import { LAB_TYPES } from './lab.model.js';

export const updateLabProfileSchema = Joi.object({
  name: Joi.string().trim().min(2).max(200),
  type: Joi.string().valid(...LAB_TYPES),
  description: Joi.string().trim().max(2000).allow('', null),
  ownerName: Joi.string().trim().max(120).allow('', null),
  registrationNumber: Joi.string().trim().min(3).max(80),
  accreditations: Joi.array().items(Joi.string().trim().max(60)).max(20),
  logo: Joi.string().uri().allow('', null),
  phone: Joi.string().trim().max(20),
  email: Joi.string().email({ tlds: false }).allow('', null),
  website: Joi.string().uri().allow('', null),
  address: Joi.object({
    line1: Joi.string().trim().max(200).allow('', null),
    line2: Joi.string().trim().max(200).allow('', null),
    city: Joi.string().trim().max(100).allow('', null),
    state: Joi.string().trim().max(100).allow('', null),
    pincode: Joi.string().trim().pattern(/^\d{6}$/).allow('', null),
  }),
  location: Joi.object({
    lat: Joi.number().min(-90).max(90).required(),
    lng: Joi.number().min(-180).max(180).required(),
  }),
  homeCollectionAvailable: Joi.boolean(),
  homeCollectionCharge: Joi.number().min(0).max(100000),
  acceptsCashOnService: Joi.boolean(),
  timings: Joi.object({
    is24x7: Joi.boolean(),
    open: Joi.string().pattern(/^\d{2}:\d{2}$/),
    close: Joi.string().pattern(/^\d{2}:\d{2}$/),
  }),
}).min(1);
