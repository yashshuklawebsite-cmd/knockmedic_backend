import Joi from 'joi';
import { NOTIFICATION_TYPES } from './notification.model.js';

export const listNotificationsQuerySchema = Joi.object({
  page:   Joi.number().integer().min(1).default(1),
  limit:  Joi.number().integer().min(1).max(50).default(20),
  type:   Joi.string().valid(...NOTIFICATION_TYPES),
  unread: Joi.boolean(),
});

export const fcmTokenSchema = Joi.object({
  fcmToken: Joi.string().trim().min(10).max(500).required(),
});

export const testNotificationSchema = Joi.object({
  title: Joi.string().trim().max(150).default('Test notification'),
  body:  Joi.string().trim().max(500).default('This is a test notification from KnockMedic.'),
  type:  Joi.string().valid(...NOTIFICATION_TYPES).default('general'),
});
