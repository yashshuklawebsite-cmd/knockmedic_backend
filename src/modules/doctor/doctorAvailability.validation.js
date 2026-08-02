import Joi from 'joi';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const timeStr = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).messages({
  'string.pattern.base': 'Time must be in HH:MM (24h) format',
});

const dayItem = Joi.object({
  day: Joi.string().valid(...DAYS).required(),
  isAvailable: Joi.boolean().default(true),
  startTime: timeStr.default('09:00'),
  endTime: timeStr.default('17:00'),
  slotDurationMinutes: Joi.number().valid(10, 15, 20, 30, 45, 60).default(30),
  breakStart: timeStr.optional().allow(null, ''),
  breakEnd: timeStr.optional().allow(null, ''),
});

export const availabilitySchema = Joi.object({
  acceptingAppointments: Joi.boolean(),
  consultationModes: Joi.object({
    clinic: Joi.boolean(),
    video: Joi.boolean(),
    emergency: Joi.boolean(),
  }),
  weeklySchedule: Joi.array().items(dayItem).max(7),
  videoSchedule: Joi.array().items(dayItem).max(7),
}).min(1);
