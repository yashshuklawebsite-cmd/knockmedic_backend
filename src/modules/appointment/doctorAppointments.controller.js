import Appointment, { ACTIVE_STATUSES } from './appointment.model.js';
import Doctor from '../doctor/doctor.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { notifyAppointmentChanged } from './appointment.realtime.js';
import { onVisitCompleted } from '../referral/referral.service.js';

const todayKey = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// Resolve the Doctor profile owned by the logged-in user.
const myDoctorId = async (userId) => {
  const doctor = await Doctor.findOne({ userId }).select('_id').lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  return doctor._id;
};

// ─── GET /api/v1/appointments/doctor ──────────────────────────────────────────
// Doctor-side list of appointments (the caller is the doctor).
export const getDoctorAppointments = asyncHandler(async (req, res) => {
  const doctorId = await myDoctorId(req.user._id);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const { filter, status } = req.query;

  const query = { doctorId };
  const now = new Date();
  if (filter === 'today') query.dateKey = todayKey();
  else if (filter === 'upcoming') { query.status = { $in: ACTIVE_STATUSES }; query.scheduledAt = { $gte: now }; }
  else if (filter === 'past') query.scheduledAt = { $lt: now };
  if (status) query.status = status; // explicit status overrides

  const ascending = filter === 'upcoming' || filter === 'today';
  const skip = (page - 1) * limit;

  const [appointments, total] = await Promise.all([
    Appointment.find(query)
      .populate('hospitalId', 'name address.city')
      .sort({ scheduledAt: ascending ? 1 : -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Appointment.countDocuments(query),
  ]);

  return sendSuccess(res, {
    message: 'Appointments fetched',
    data: { appointments, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── PATCH /api/v1/appointments/doctor/:id/status ─────────────────────────────
// Doctor status transitions: confirm | complete | no-show | cancel.
const TRANSITIONS = {
  confirm:  { from: ['booked'],                         to: 'confirmed', freeSlot: false },
  complete: { from: ['booked', 'confirmed', 'arrived', 'in-consultation'], to: 'completed', freeSlot: true },
  'no-show':{ from: ['booked', 'confirmed', 'arrived'], to: 'no-show',   freeSlot: true },
  cancel:   { from: ['pending_payment', 'booked', 'confirmed', 'arrived'], to: 'cancelled', freeSlot: true },
};

export const updateDoctorAppointmentStatus = asyncHandler(async (req, res) => {
  const doctorId = await myDoctorId(req.user._id);
  const { action, reason } = req.body;

  const rule = TRANSITIONS[action];
  if (!rule) throw ApiError.badRequest('Invalid action');

  const appointment = await Appointment.findOne({ _id: req.params.id, doctorId });
  if (!appointment) throw ApiError.notFound('Appointment not found');

  if (!rule.from.includes(appointment.status)) {
    throw ApiError.badRequest(`A '${appointment.status}' appointment cannot be ${action === 'no-show' ? 'marked no-show' : action + 'ed'}`);
  }

  appointment.status = rule.to;
  if (rule.freeSlot) appointment.holdsSlot = false;
  if (action === 'cancel') {
    appointment.cancellation = { reason: reason || 'Cancelled by doctor', by: 'doctor', at: new Date() };
  }
  await appointment.save();
  notifyAppointmentChanged(appointment, 'status');

  // Same trusted completion event that settles the doctor's normal earnings —
  // reuse it to settle any referral credit owed to the referring doctor.
  if (action === 'complete') await onVisitCompleted(appointment);

  return sendSuccess(res, { message: `Appointment ${rule.to}`, data: { appointment } });
});
