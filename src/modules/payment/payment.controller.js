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
import { createRazorpayOrder, verifyPaymentSignature, razorpayKeyId } from '../../config/razorpay.js';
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
  const receipt = `km_${purpose}_${String(referenceId).slice(-10)}_${Date.now().toString().slice(-6)}`;

  const order = await createRazorpayOrder({
    amountPaise,
    receipt,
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
    receipt,
    razorpayOrderId: order.id,
    status: 'created',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Payment order created',
    data: {
      keyId: razorpayKeyId(),
      order: { id: order.id, amount: order.amount, currency: order.currency },
      payment: { _id: payment._id, amount, purpose },
      prefill: { name: req.user.name, email: req.user.email || '', contact: req.user.phone || '' },
    },
  });
});

// ─── POST /api/v1/payments/verify ─────────────────────────────────────────────
export const verifyPayment = asyncHandler(async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

  const payment = await Payment.findOne({ razorpayOrderId: razorpay_order_id, userId: req.user._id });
  if (!payment) throw ApiError.notFound('Payment order not found');

  if (!verifyPaymentSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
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
  payment.razorpayPaymentId = razorpay_payment_id;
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
