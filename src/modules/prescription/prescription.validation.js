import Joi from 'joi';

const objectId = Joi.string().hex().length(24);

const medicine = Joi.object({
  name:         Joi.string().trim().min(1).max(120).required(),
  dosage:       Joi.string().trim().max(60).allow(''),
  frequency:    Joi.string().trim().max(60).allow(''),
  duration:     Joi.string().trim().max(60).allow(''),
  instructions: Joi.string().trim().max(200).allow(''),
});

export const createPrescriptionSchema = Joi.object({
  appointmentId: objectId,
  doctorId:      objectId,
  doctorName:    Joi.string().trim().min(2).max(120).required(),
  specialization:Joi.string().trim().max(120).allow(''),
  patient: Joi.object({
    name:   Joi.string().trim().max(100).allow(''),
    age:    Joi.number().integer().min(0).max(120),
    gender: Joi.string().valid('male', 'female', 'other'),
  }),
  date:        Joi.date().iso().max('now'),
  diagnosis:   Joi.string().trim().max(500).allow(''),
  medicines:   Joi.array().items(medicine).min(1).required(),
  advice:      Joi.string().trim().max(1000).allow(''),
  followUpDate:Joi.date().iso(),
});

export const uploadPrescriptionSchema = Joi.object({
  doctorName: Joi.string().trim().min(2).max(120).required(),
  date:       Joi.date().iso().max('now'),
  diagnosis:  Joi.string().trim().max(500).allow(''),
});

export const listPrescriptionsQuerySchema = Joi.object({
  page:   Joi.number().integer().min(1).default(1),
  limit:  Joi.number().integer().min(1).max(50).default(20),
  source: Joi.string().valid('manual', 'uploaded', 'appointment'),
  search: Joi.string().trim().max(100).allow(''),
});

// Doctor writes a structured prescription for an appointment's patient.
export const doctorPrescriptionSchema = Joi.object({
  appointmentId: objectId.required(),
  diagnosis: Joi.string().trim().max(500).allow('', null),
  medicines: Joi.array().items(Joi.object({
    name:         Joi.string().trim().min(1).max(200).required(),
    dosage:       Joi.string().trim().max(100).allow('', null),
    frequency:    Joi.string().trim().max(100).allow('', null),
    duration:     Joi.string().trim().max(100).allow('', null),
    instructions: Joi.string().trim().max(200).allow('', null),
  })).min(1).required().messages({ 'array.min': 'Add at least one medicine' }),
  advice: Joi.string().trim().max(1000).allow('', null),
  followUpDate: Joi.date().optional().allow(null, ''),
});
