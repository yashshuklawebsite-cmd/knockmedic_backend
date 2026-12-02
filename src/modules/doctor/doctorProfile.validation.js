import Joi from 'joi';
import { SPECIALIZATIONS, GENDERS } from './doctor.model.js';

const qualification = Joi.object({
  degree: Joi.string().trim().max(120).required(),
  institution: Joi.string().trim().max(200).allow('', null),
  year: Joi.number().integer().min(1930).max(new Date().getFullYear()).allow(null),
});

export const updateDoctorProfileSchema = Joi.object({
  name: Joi.string().trim().min(2).max(120),
  gender: Joi.string().valid(...GENDERS).allow(null),
  dateOfBirth: Joi.date().iso().max('now').allow(null),
  specialization: Joi.string().valid(...SPECIALIZATIONS),
  qualifications: Joi.array().items(qualification).max(20),
  experience: Joi.number().integer().min(0).max(60),
  languages: Joi.array().items(Joi.string().trim().max(40)).max(20),
  about: Joi.string().trim().max(1000).allow('', null),
  clinicName: Joi.string().trim().max(200).allow('', null),
  issuingCouncil: Joi.string().trim().max(200).allow('', null),
  medicalRegistrationNumber: Joi.string().trim().min(3).max(60),
  phone: Joi.string().trim().max(20).allow('', null),
  profilePhoto: Joi.string().uri().allow('', null),
  clinicAddress: Joi.object({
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
  fees: Joi.object({
    clinic: Joi.number().min(0).max(100000),
    video: Joi.number().min(0).max(100000),
    emergency: Joi.number().min(0).max(100000),
  }),
  acceptsCashOnClinic: Joi.boolean(),
}).min(1);
