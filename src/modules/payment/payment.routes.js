import express from 'express';
import { createOrder, verifyPayment, listPayments, getPaymentById } from './payment.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { ensureRazorpayConfigured } from '../../config/razorpay.js';
import { createOrderSchema, verifyPaymentSchema } from './payment.validation.js';

const router = express.Router();

router.use(verifyJWT);

router.post('/order',  ensureRazorpayConfigured, validate(createOrderSchema), createOrder);
router.post('/verify', ensureRazorpayConfigured, validate(verifyPaymentSchema), verifyPayment);
router.get('/',        listPayments);
router.get('/:id',     validate(mongoIdSchema('id'), 'params'), getPaymentById);

export default router;
