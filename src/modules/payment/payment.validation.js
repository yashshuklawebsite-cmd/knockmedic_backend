import Joi from 'joi';
import { PAYMENT_PURPOSES } from './payment.model.js';

const objectId = Joi.string().hex().length(24);

export const createOrderSchema = Joi.object({
  purpose:     Joi.string().valid(...PAYMENT_PURPOSES).required(),
  referenceId: objectId.required(),
});

export const verifyPaymentSchema = Joi.object({
  razorpay_order_id:   Joi.string().required(),
  razorpay_payment_id: Joi.string().required(),
  razorpay_signature:  Joi.string().required(),
});
