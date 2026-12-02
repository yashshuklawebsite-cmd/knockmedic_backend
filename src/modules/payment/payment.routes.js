import express from 'express';
import {
  createOrder,
  verifyPayment,
  listPayments,
  getPaymentById,
  createCampOrder,
  verifyCampOrder,
  sendCampEmail,
  handleCashfreeWebhook,
} from './payment.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { ensureCashfreeConfigured } from '../../config/cashfree.js';
import { createOrderSchema, verifyPaymentSchema } from './payment.validation.js';

const router = express.Router();

// Public camp registration & server-to-server webhook routes (no verifyJWT required)
router.post('/camp-order', ensureCashfreeConfigured, createCampOrder);
router.post('/camp-verify', ensureCashfreeConfigured, verifyCampOrder);
router.post('/camp-email', sendCampEmail);
router.post('/webhook', ensureCashfreeConfigured, handleCashfreeWebhook);

router.use(verifyJWT);

router.post('/order',  ensureCashfreeConfigured, validate(createOrderSchema), createOrder);
router.post('/verify', ensureCashfreeConfigured, validate(verifyPaymentSchema), verifyPayment);
router.get('/',        listPayments);
router.get('/:id',     validate(mongoIdSchema('id'), 'params'), getPaymentById);

export default router;
