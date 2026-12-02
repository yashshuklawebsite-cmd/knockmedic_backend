import Payment from './payment.model.js';
import Appointment from '../appointment/appointment.model.js';
import LabBooking from '../lab/labBooking.model.js';
import { notifyAppointmentChanged } from '../appointment/appointment.realtime.js';
import { notifyBookingChanged } from '../lab/labBooking.realtime.js';
import Consultation from '../consultation/consultation.model.js';
import { scheduleConsultationReminder } from '../../config/agenda.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import {
  createCashfreeOrder,
  getCashfreeOrderStatus,
  getCashfreeOrderPayments,
  extractCashfreePaymentSnapshot,
  isCashfreeProduction,
  verifyCashfreeSignature,
} from '../../config/cashfree.js';
import { sendCampConfirmationEmail } from '../../config/mailer.js';
import { notify } from '../notification/notification.service.js';

// Resolve the payable target → { amount, referenceModel, alreadyPaid }
const resolveTarget = async (purpose, referenceId, userId) => {
  if (purpose === 'appointment' || purpose === 'video') {
    const appt = await Appointment.findOne({ _id: referenceId, userId }).lean();
    if (!appt) throw ApiError.notFound('Appointment not found');
    if (purpose === 'video' && appt.consultationMode !== 'video') {
      throw ApiError.badRequest('This appointment is not a video consultation');
    }
    // A hold that already expired (or was released) can't be paid for — the slot
    // may have been taken by someone else. Make the user pick a slot again.
    const holdExpired = appt.status === 'pending_payment'
      && appt.holdExpiresAt && new Date(appt.holdExpiresAt) < new Date();
    if (['expired', 'cancelled'].includes(appt.status) || holdExpired) {
      throw ApiError.badRequest('Your slot reservation expired. Please book the slot again.');
    }
    return { amount: appt.fee || 0, referenceModel: 'Appointment', alreadyPaid: appt.paymentStatus === 'paid' };
  }
  if (purpose === 'consultation') {
    const c = await Consultation.findOne({ _id: referenceId, userId }).lean();
    if (!c) throw ApiError.notFound('Consultation not found');
    return { amount: c.fee || 0, referenceModel: 'Consultation', alreadyPaid: c.paymentStatus === 'paid' };
  }
  // lab
  const lb = await LabBooking.findOne({ _id: referenceId, userId }).lean();
  if (!lb) throw ApiError.notFound('Lab booking not found');
  return { amount: lb.totalAmount || 0, referenceModel: 'LabBooking', alreadyPaid: lb.paymentStatus === 'paid' };
};

// Map a referenceModel → { model, paidUpdate, screen } for post-payment handling.
const REFERENCE_MAP = {
  // On payment, promote the payment hold into a real, confirmed booking and
  // clear its expiry so it never auto-releases.
  Appointment:  { model: Appointment, paidUpdate: { paymentStatus: 'paid', status: 'booked', holdsSlot: true, holdExpiresAt: null }, screen: 'AppointmentScreen' },
  LabBooking:   { model: LabBooking,  paidUpdate: { paymentStatus: 'paid' }, screen: 'LabTestScreen' },
  Consultation: { model: Consultation, paidUpdate: { paymentStatus: 'paid', status: 'active', startedAt: new Date() }, screen: 'AppointmentScreen' },
};

// ─── POST /api/v1/payments/order ──────────────────────────────────────────────
export const createOrder = asyncHandler(async (req, res) => {
  const { purpose, referenceId } = req.body;
  const { amount, referenceModel, alreadyPaid } = await resolveTarget(purpose, referenceId, req.user._id);

  if (alreadyPaid) throw ApiError.badRequest('This booking is already paid');
  if (!amount || amount <= 0) throw ApiError.badRequest('Nothing to pay for this booking');

  const amountPaise = Math.round(amount * 100);
  const orderId = `km_${purpose}_${Date.now()}`;

  const order = await createCashfreeOrder({
    amountRupees: amount,
    orderId,
    customerName: req.user.name || 'Patient',
    customerEmail: req.user.email || 'patient@knockmedic.com',
    customerPhone: req.user.phone || '9999999999',
    notes: { purpose, referenceId: String(referenceId), userId: String(req.user._id) },
  });

  const payment = await Payment.create({
    userId: req.user._id,
    purpose,
    referenceId,
    referenceModel,
    amount,
    amountPaise,
    currency: 'INR',
    receipt: orderId,
    cashfreeOrderId: order.order_id || orderId,
    cfOrderStatus: order.order_status || null,
    status: 'created',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Payment order created',
    data: {
      orderId: order.order_id || orderId,
      paymentSessionId: order.payment_session_id,
      order: {
        id: order.order_id || orderId,
        cfOrderId: order.cf_order_id,
        paymentSessionId: order.payment_session_id,
        amount,
        currency: order.order_currency || 'INR',
      },
      payment: { _id: payment._id, amount, purpose },
      prefill: { name: req.user.name, email: req.user.email || '', contact: req.user.phone || '' },
    },
  });
});

// ─── POST /api/v1/payments/camp-order (Public) ────────────────────────────────
export const createCampOrder = asyncHandler(async (req, res) => {
  const { name, email, phone, couponCode } = req.body || {};

  if (!name || !email || !phone) {
    throw ApiError.badRequest('Name, email, and phone are required');
  }

  const BASE_PRICE = 299;
  const VALID_COUPONS = { myKnockmedic1: 50 };
  let discount = 0;

  if (typeof couponCode === 'string' && VALID_COUPONS[couponCode.trim()]) {
    discount = VALID_COUPONS[couponCode.trim()];
  }

  const finalAmount = BASE_PRICE - discount;
  const orderId = `km_camp_${Date.now()}`;
  const cleanName = String(name).trim();
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPhone = String(phone).trim();

  const order = await createCashfreeOrder({
    amountRupees: finalAmount,
    orderId,
    customerName: cleanName,
    customerEmail: cleanEmail,
    customerPhone: cleanPhone,
    notes: { purpose: 'camp', userId: 'guest' },
  });

  const resolvedOrderId = order.order_id || orderId;
  await Payment.create({
    userId: null,
    purpose: 'camp',
    referenceId: null,
    referenceModel: 'CampEvent',
    eventName: 'Heart & Bone Health Screening Camp',
    customerName: cleanName,
    customerEmail: cleanEmail,
    customerPhone: cleanPhone,
    amount: finalAmount,
    amountPaise: Math.round(finalAmount * 100),
    currency: order.order_currency || 'INR',
    receipt: orderId,
    cashfreeOrderId: resolvedOrderId,
    cfOrderStatus: order.order_status || 'ACTIVE',
    couponCode: discount > 0 && typeof couponCode === 'string' ? couponCode.trim() : null,
    discountAmount: discount,
    status: 'created',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Camp payment order created',
    data: {
      orderId: resolvedOrderId,
      paymentSessionId: order.payment_session_id,
      finalAmount,
      discount,
      originalAmount: BASE_PRICE,
      cashfreeMode: isCashfreeProduction() ? 'production' : 'sandbox',
    },
  });
});

// ─── POST /api/v1/payments/camp-verify (Public) ───────────────────────────────
export const verifyCampOrder = asyncHandler(async (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) {
    throw ApiError.badRequest('orderId is required');
  }

  const payment = await Payment.findOne({ cashfreeOrderId: orderId, purpose: 'camp' });
  if (!payment) {
    throw ApiError.notFound('Camp payment order not found');
  }

  const [orderStatus, attempts] = await Promise.all([
    getCashfreeOrderStatus(orderId),
    getCashfreeOrderPayments(orderId).catch(() => []),
  ]);

  const snap = extractCashfreePaymentSnapshot(orderStatus, attempts, payment);
  payment.cfOrderStatus = snap.cfStatus;
  payment.status = snap.nextStatus;
  payment.cashfreePaymentId = snap.nextPaymentId;
  payment.paymentMethod = snap.nextMethod;
  payment.paidAt = snap.nextPaidAt;

  await payment.save();
  return sendSuccess(res, { message: 'Camp payment status checked', data: { payment } });
});

// ─── POST /api/v1/payments/camp-email (Public) ─────────────────────────────────
export const sendCampEmail = asyncHandler(async (req, res) => {
  const { name, email, amountPaid, couponUsed } = req.body || {};
  if (!name || !email || amountPaid === undefined || amountPaid === null || amountPaid === '') {
    throw ApiError.badRequest('name, email and amountPaid are required');
  }
  await sendCampConfirmationEmail({ name, email, amountPaid, couponUsed: !!couponUsed });
  return sendSuccess(res, { message: 'Confirmation email sent' });
});

// ─── POST /api/v1/payments/verify ─────────────────────────────────────────────
export const verifyPayment = asyncHandler(async (req, res) => {
  const { cashfree_order_id, cashfree_payment_id } = req.body;

  const payment = await Payment.findOne({ cashfreeOrderId: cashfree_order_id, userId: req.user._id });
  if (!payment) throw ApiError.notFound('Payment order not found');

  const orderStatus = await getCashfreeOrderStatus(cashfree_order_id);
  payment.cfOrderStatus = orderStatus?.order_status || null;

  if (orderStatus?.order_status !== 'PAID') {
    payment.status = 'failed';
    await payment.save();
    // Payment didn't go through → free the reserved slot so others can book it.
    if (payment.referenceModel === 'Appointment') {
      await Appointment.updateOne(
        { _id: payment.referenceId, paymentStatus: { $ne: 'paid' }, status: 'pending_payment' },
        { $set: { status: 'cancelled', holdsSlot: false, cancellation: { reason: 'Payment failed', by: 'system', at: new Date() } } }
      );
    }
    throw ApiError.badRequest('Payment verification failed');
  }

  payment.status = 'paid';
  payment.cashfreePaymentId = cashfree_payment_id || orderStatus?.cf_order_id || null;
  payment.paidAt = new Date();
  await payment.save();

  // Mark the related booking paid (and activate consultations).
  const ref = REFERENCE_MAP[payment.referenceModel] || REFERENCE_MAP.LabBooking;
  await ref.model.updateOne({ _id: payment.referenceId }, ref.paidUpdate);

  // Live-update the provider's list now the booking is paid/confirmed.
  if (payment.referenceModel === 'Appointment') {
    const appt = await Appointment.findById(payment.referenceId).select('_id doctorId doctorName dateKey startTime userId status scheduledAt').lean();
    notifyAppointmentChanged(appt, 'booked', { title: 'New appointment booked', body: 'A patient booked and paid for an appointment.' });
  } else if (payment.referenceModel === 'LabBooking') {
    const lb = await LabBooking.findById(payment.referenceId).select('_id labId userId status scheduledDate').lean();
    notifyBookingChanged(lb, 'paid', { title: 'New booking received', body: 'A patient booked and paid for lab tests.' });
  }

  // Scheduled consultation → schedule the 5-min "tap to join" reminder (Agenda).
  if (payment.referenceModel === 'Consultation') {
    const c = await Consultation.findById(payment.referenceId).lean();
    if (c?.scheduledAt) await scheduleConsultationReminder(c);
  }

  notify({
    userId: req.user._id,
    title: 'Payment successful',
    body: `Your payment of ₹${payment.amount} was received. Booking confirmed.`,
    type: 'payment',
    data: { screen: ref.screen, referenceId: String(payment.referenceId) },
    relatedId: payment.referenceId,
    relatedModel: payment.referenceModel,
  });

  return sendSuccess(res, { message: 'Payment verified', data: { payment } });
});

// ─── GET /api/v1/payments ─────────────────────────────────────────────────────
export const listPayments = asyncHandler(async (req, res) => {
  const page = Number(req.query.page) || 1;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const skip = (page - 1) * limit;

  const [payments, total] = await Promise.all([
    Payment.find({ userId: req.user._id }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Payment.countDocuments({ userId: req.user._id }),
  ]);

  return sendSuccess(res, { message: 'Payments', data: { payments, pagination: buildPaginationMeta(total, page, limit) } });
});

// ─── GET /api/v1/payments/:id ─────────────────────────────────────────────────
export const getPaymentById = asyncHandler(async (req, res) => {
  const payment = await Payment.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!payment) throw ApiError.notFound('Payment not found');
  return sendSuccess(res, { data: { payment } });
});

// ─── POST /api/v1/payments/webhook (Cashfree Server-to-Server) ─────────────────
export const handleCashfreeWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers['x-webhook-signature'];
  const timestamp = req.headers['x-webhook-timestamp'] || '';
  const rawBody = req.rawBody || JSON.stringify(req.body || {});

  if (!verifyCashfreeSignature(rawBody, signature, String(timestamp))) {
    throw ApiError.unauthorized('Invalid Cashfree webhook signature');
  }

  const eventType = req.body?.type || '';
  const orderData = req.body?.data?.order || {};
  const paymentData = req.body?.data?.payment || {};
  const customerData = req.body?.data?.customer_details || {};

  const orderId = orderData?.order_id;
  if (!orderId) {
    return sendSuccess(res, { message: 'Webhook acknowledged (no order_id)' });
  }

  let payment = await Payment.findOne({ cashfreeOrderId: orderId });
  const isSuccessEvent =
    eventType === 'PAYMENT_SUCCESS_WEBHOOK' || paymentData?.payment_status === 'SUCCESS';
  const isFailureEvent =
    ['PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK'].includes(eventType) ||
    ['FAILED', 'USER_DROPPED', 'CANCELLED'].includes(paymentData?.payment_status);

  if (!payment && isSuccessEvent) {
    // Reconcile server-to-server even if client order persistence missed an older event
    const inferredPurpose = String(orderId).includes('_camp_') ? 'camp' : 'appointment';
    payment = await Payment.create({
      userId: null,
      purpose: inferredPurpose,
      referenceId: null,
      referenceModel: inferredPurpose === 'camp' ? 'CampEvent' : 'Appointment',
      eventName:
        inferredPurpose === 'camp'
          ? 'Heart & Bone Health Screening Camp'
          : 'Cashfree Online Payment',
      customerName: customerData?.customer_name || 'KnockMedic User',
      customerEmail: customerData?.customer_email || undefined,
      customerPhone: customerData?.customer_phone || undefined,
      amount: Number(paymentData?.payment_amount || orderData?.order_amount || 0),
      amountPaise: Math.round(Number(paymentData?.payment_amount || orderData?.order_amount || 0) * 100),
      currency: paymentData?.payment_currency || orderData?.order_currency || 'INR',
      receipt: orderId,
      cashfreeOrderId: orderId,
      status: 'created',
    });
  }

  if (!payment) {
    return sendSuccess(res, { message: 'Webhook acknowledged (order not tracked)' });
  }

  const wasAlreadyPaid = payment.status === 'paid';
  if (isSuccessEvent) {
    payment.status = 'paid';
    payment.cfOrderStatus = 'PAID';
    payment.cashfreePaymentId = paymentData?.cf_payment_id
      ? String(paymentData.cf_payment_id)
      : payment.cashfreePaymentId;
    payment.paymentMethod = paymentData?.payment_group || payment.paymentMethod;
    payment.paidAt = paymentData?.payment_time
      ? new Date(paymentData.payment_time)
      : (payment.paidAt || new Date());
    await payment.save();

    if (!wasAlreadyPaid && payment.referenceId && REFERENCE_MAP[payment.referenceModel]) {
      const ref = REFERENCE_MAP[payment.referenceModel];
      await ref.model.updateOne({ _id: payment.referenceId }, ref.paidUpdate);
    }
  } else if (isFailureEvent && !wasAlreadyPaid) {
    payment.status = 'failed';
    payment.cfOrderStatus = paymentData?.payment_status || 'FAILED';
    await payment.save();
  }

  return sendSuccess(res, { message: 'Cashfree webhook processed' });
});
