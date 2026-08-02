import Consultation from './consultation.model.js';
import Doctor from '../doctor/doctor.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { notify } from '../notification/notification.service.js';
import { emitToConsultation } from '../../config/socket.js';
import { cancelConsultationReminder } from '../../config/agenda.js';

const TYPE_LABEL = { chat: 'Chat consultation', audio: 'Audio consultation', emergency: 'Emergency audio consultation' };

// Server-authoritative fee for a consultation type (never trust client amounts).
const feeForType = (doctor, type) => {
  const base = doctor.fees?.video || doctor.fees?.clinic || 399;
  if (type === 'chat')      return Math.round(base * 0.7);
  if (type === 'emergency') return Math.round(base * 1.6);
  return base; // audio
};

// Canned doctor acknowledgements so the demo chat feels responsive until a real
// doctor client connects. Replace with real doctor-side messaging in production.
const AUTO_REPLIES = [
  'Thanks for sharing. How long have you been experiencing this?',
  'Understood. On a scale of 1–10, how would you rate it?',
  'Any fever, or does it change with movement or food?',
  'Got it — please rest and stay hydrated. I’m preparing a short prescription.',
  'I’ve noted everything. Your digital prescription will arrive here shortly. Take care!',
];

// Combine a scheduled date (calendar day) + a "10:30 AM" slot label into an
// exact start Date. Stored on the consultation so the scheduler is exact.
const slotDate = (dateVal, slot) => {
  if (!dateVal) return null;
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return null;
  const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(slot || '');
  let hh = 9, mm = 0;
  if (m) { hh = parseInt(m[1], 10) % 12; if (/pm/i.test(m[3] || '')) hh += 12; mm = parseInt(m[2], 10); }
  const t = new Date(d); t.setHours(hh, mm, 0, 0);
  return t;
};

// ─── POST /api/v1/consultations ───────────────────────────────────────────────
export const createConsultation = asyncHandler(async (req, res) => {
  const { doctorId, type, scheduledDate, scheduledSlot, patient } = req.body;

  const doctor = await Doctor.findOne({ _id: doctorId, isActive: true });
  if (!doctor) throw ApiError.notFound('Doctor not found or unavailable');

  if (type !== 'emergency' && scheduledDate) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (new Date(scheduledDate) < today) throw ApiError.badRequest('Scheduled date cannot be in the past');
  }

  const fee = feeForType(doctor, type);

  const consultation = await Consultation.create({
    userId:   req.user._id,
    doctorId: doctor._id,
    doctorName:           doctor.name,
    doctorSpecialization: doctor.specialization,
    doctorPhoto:          doctor.profilePhoto || null,
    type,
    fee,
    scheduledDate: type === 'emergency' ? null : scheduledDate,
    scheduledSlot: type === 'emergency' ? null : (scheduledSlot || null),
    scheduledAt:   type === 'emergency' ? null : slotDate(scheduledDate, scheduledSlot),
    patient: {
      name:  patient?.name || req.user.name,
      phone: patient?.phone || req.user.phone,
    },
    status: 'pending',
    paymentStatus: 'pending',
  });

  notify({
    userId: req.user._id,
    title: `${TYPE_LABEL[type]} booked`,
    body: `Your ${TYPE_LABEL[type].toLowerCase()} with ${doctor.name} is reserved. Complete payment to begin.`,
    type: 'appointment',
    data: { screen: 'AppointmentScreen', consultationId: String(consultation._id) },
    relatedId: consultation._id,
    relatedModel: 'Consultation',
  });

  return sendSuccess(res, { statusCode: 201, message: 'Consultation booked', data: { consultation } });
});

// ─── GET /api/v1/consultations ────────────────────────────────────────────────
export const listConsultations = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.query;
  const skip = (page - 1) * limit;
  const filter = { userId: req.user._id };
  if (status) filter.status = status;

  const [rows, total] = await Promise.all([
    Consultation.find(filter).select('-messages').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Consultation.countDocuments(filter),
  ]);

  return sendSuccess(res, { data: { consultations: rows, pagination: buildPaginationMeta(total, page, limit) } });
});

// ─── GET /api/v1/consultations/:id ────────────────────────────────────────────
export const getConsultationById = asyncHandler(async (req, res) => {
  const consultation = await Consultation.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!consultation) throw ApiError.notFound('Consultation not found');
  return sendSuccess(res, { data: { consultation } });
});

// ─── GET /api/v1/consultations/:id/messages ───────────────────────────────────
export const getMessages = asyncHandler(async (req, res) => {
  const consultation = await Consultation.findOne({ _id: req.params.id, userId: req.user._id }).select('messages').lean();
  if (!consultation) throw ApiError.notFound('Consultation not found');
  return sendSuccess(res, { data: { messages: consultation.messages || [] } });
});

// ─── POST /api/v1/consultations/:id/messages ──────────────────────────────────
export const postMessage = asyncHandler(async (req, res) => {
  const { text } = req.body;

  const consultation = await Consultation.findOne({ _id: req.params.id, userId: req.user._id });
  if (!consultation) throw ApiError.notFound('Consultation not found');
  if (consultation.status === 'cancelled') throw ApiError.badRequest('This consultation has ended');
  if (consultation.type !== 'chat') throw ApiError.badRequest('Messaging is only available for chat consultations');

  // 1. Store the patient's message.
  consultation.messages.push({ senderRole: 'patient', senderId: req.user._id, text });
  const patientMsg = consultation.messages[consultation.messages.length - 1];

  // 2. Demo auto-acknowledgement from the doctor side.
  const priorPatientMsgs = consultation.messages.filter((m) => m.senderRole === 'patient').length;
  const replyText = AUTO_REPLIES[Math.min(priorPatientMsgs - 1, AUTO_REPLIES.length - 1)];
  consultation.messages.push({ senderRole: 'doctor', senderId: consultation.doctorId, text: replyText });
  const doctorMsg = consultation.messages[consultation.messages.length - 1];

  await consultation.save();

  // 3. Real-time delivery to anyone in the consultation room.
  emitToConsultation(String(consultation._id), 'consultation:message', patientMsg.toObject());
  emitToConsultation(String(consultation._id), 'consultation:message', doctorMsg.toObject());

  return sendSuccess(res, { statusCode: 201, message: 'Message sent', data: { message: patientMsg, reply: doctorMsg } });
});

// ─── PATCH /api/v1/consultations/:id/complete ─────────────────────────────────
export const completeConsultation = asyncHandler(async (req, res) => {
  const consultation = await Consultation.findOne({ _id: req.params.id, userId: req.user._id });
  if (!consultation) throw ApiError.notFound('Consultation not found');
  consultation.status = 'completed';
  consultation.completedAt = new Date();
  await consultation.save();
  cancelConsultationReminder(consultation._id); // no reminder needed once finished
  return sendSuccess(res, { message: 'Consultation completed', data: { consultation } });
});
