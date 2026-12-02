import Doctor from '../doctor/doctor.model.js';
import Appointment, { ACTIVE_STATUSES } from './appointment.model.js';
import TriageSession from '../triage/triageSession.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { notify } from '../notification/notification.service.js';
import { notifyAppointmentChanged } from './appointment.realtime.js';
import {
  generateDaySlots, dayNameFromKey, scheduledAtFrom,
  todayKey, nowMinutesUTC, toMinutes,
} from '../../utils/time.util.js';

// How long a slot stays reserved while the user completes payment. After this,
// the hold is treated as released and the slot becomes bookable by anyone.
const HOLD_MINUTES = 5;

// A live payment hold whose deadline has passed no longer occupies the slot.
// Matches records that STILL occupy a slot right now: any confirmed booking
// (status-based, so it stays backward-compatible with bookings created before
// this field existed), or a pending-payment hold that hasn't expired yet.
const occupiesSlotFilter = () => ({
  $or: [
    { status: { $in: ['booked', 'confirmed'] } },
    { status: 'pending_payment', holdExpiresAt: { $gt: new Date() } },
  ],
});

// Frees any expired pending-payment holds for a doctor/date(/slot) so the DB
// unique index no longer blocks a fresh booking. Safe to call before booking.
const releaseExpiredHolds = async (doctorId, dateKey, startTime) => {
  await Appointment.updateMany(
    {
      doctorId,
      dateKey,
      ...(startTime ? { startTime } : {}),
      status: 'pending_payment',
      holdsSlot: true,
      holdExpiresAt: { $lte: new Date() },
    },
    { $set: { status: 'expired', holdsSlot: false } }
  );
};

// Loads a bookable doctor or throws 404.
const getBookableDoctor = async (doctorId) => {
  const doctor = await Doctor.findOne({ _id: doctorId, isVerified: true, isActive: true });
  if (!doctor) throw ApiError.notFound('Doctor not found or unavailable');
  return doctor;
};

// Resolves the available slots for a doctor on a given date (throws on bad date/leave).
const resolveSlots = (doctor, dateKey, mode) => {
  if (dateKey < todayKey()) throw ApiError.badRequest('Date is in the past');
  if ((doctor.leaveDates || []).includes(dateKey)) {
    return { onLeave: true, slots: [] };
  }
  const dayName = dayNameFromKey(dateKey);
  // Video consults can have their own hours; fall back to the general schedule
  // when no separate video schedule is configured.
  const source = (mode === 'video' && (doctor.videoSchedule || []).length)
    ? doctor.videoSchedule
    : doctor.weeklySchedule;
  const sched = (source || []).find((d) => d.day === dayName);
  let slots = generateDaySlots(sched);
  // Drop slots whose start time has already passed today.
  if (dateKey === todayKey()) {
    const now = nowMinutesUTC();
    slots = slots.filter((s) => toMinutes(s.startTime) > now);
  }
  return { onLeave: false, dayName, slots };
};

// ─── GET /api/v1/appointments/doctors/:doctorId/slots?date= ───────────────────
export const getDoctorSlots = asyncHandler(async (req, res) => {
  const { doctorId } = req.params;
  const { date } = req.query;

  const doctor = await getBookableDoctor(doctorId);
  const { onLeave, dayName, slots } = resolveSlots(doctor, date, req.query.mode);

  // Free any expired holds first so their slots show as available again.
  await releaseExpiredHolds(doctorId, date);

  const active = await Appointment.find({ doctorId, dateKey: date, ...occupiesSlotFilter() })
    .select('startTime').lean();
  const booked = new Set(active.map((a) => a.startTime));

  const result = slots.map((s) => ({ ...s, isBooked: booked.has(s.startTime) }));

  return sendSuccess(res, {
    message: onLeave ? 'Doctor is on leave on this date' : 'Slots fetched',
    data: {
      date,
      day: dayName || null,
      onLeave,
      availableCount: result.filter((s) => !s.isBooked).length,
      slots: result,
    },
  });
});

// ─── POST /api/v1/appointments ────────────────────────────────────────────────
export const bookAppointment = asyncHandler(async (req, res) => {
  const { doctorId, date, startTime, consultationMode, paymentMethod = 'online', reason, patient } = req.body;

  const doctor = await getBookableDoctor(doctorId);
  // Use the requested consultationMode (from req.body above).
  const { onLeave, slots } = resolveSlots(doctor, date, consultationMode);
  if (onLeave) throw ApiError.badRequest('Doctor is on leave on this date');

  const slot = slots.find((s) => s.startTime === startTime);
  if (!slot) throw ApiError.badRequest('Selected time is not an available slot');

  // Consultation mode must be offered by the doctor
  if (doctor.consultationModes && doctor.consultationModes[consultationMode] === false) {
    throw ApiError.badRequest(`Doctor does not offer ${consultationMode} consultations`);
  }

  // Server-side validation for Cash on Clinic
  if (paymentMethod === 'cash_on_clinic') {
    if (consultationMode !== 'clinic') {
      throw ApiError.badRequest('Cash on Clinic payment is only available for in-person Clinic Visits');
    }
    if (!doctor.acceptsCashOnClinic) {
      throw ApiError.badRequest('This doctor has not enabled Cash on Clinic payments');
    }
  }

  // Release any expired hold on this exact slot before we check/insert, so an
  // abandoned payment by someone else doesn't keep the slot locked.
  await releaseExpiredHolds(doctor._id, date, startTime);

  // First-line conflict check (DB unique index is the final guard).
  const clash = await Appointment.findOne({
    doctorId, dateKey: date, startTime, ...occupiesSlotFilter(),
  });
  if (clash) throw ApiError.conflict('This slot has just been booked. Please pick another.');

  const fee = doctor.fees?.[consultationMode] ?? doctor.fees?.clinic ?? 0;

  // Optionally attach the AI triage summary so the doctor sees it pre-consult.
  let triage;
  if (req.body.triageSessionId) {
    const session = await TriageSession.findOne({ _id: req.body.triageSessionId, userId: req.user._id })
      .select('severity specialistRecommended reasoning').lean();
    if (session) {
      triage = { sessionId: session._id, severity: session.severity, recommendedSpecialist: session.specialistRecommended, summary: session.reasoning };
    }
  }

  const isCashOnClinic = paymentMethod === 'cash_on_clinic';

  let appointment;
  try {
    appointment = await Appointment.create({
      userId:        req.user._id,
      doctorId:      doctor._id,
      doctorName:    doctor.name,
      specialization: doctor.specialization,
      doctorPhoto:   doctor.profilePhoto,
      clinicName:    doctor.clinicName,
      ...(triage ? { triage } : {}),
      date:        new Date(`${date}T00:00:00.000Z`),
      dateKey:     date,
      startTime,
      endTime:     slot.endTime,
      scheduledAt: scheduledAtFrom(date, startTime),
      consultationMode,
      paymentMethod,
      reason,
      patient,
      fee,
      // Cash on Clinic is immediately booked (payment collected in person at clinic)
      status: isCashOnClinic ? 'booked' : 'pending_payment',
      paymentStatus: isCashOnClinic ? 'pending_cash' : 'pending',
      holdsSlot: true,
      holdExpiresAt: isCashOnClinic ? null : new Date(Date.now() + HOLD_MINUTES * 60 * 1000),
    });
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('This slot has just been booked. Please pick another.');
    throw err;
  }

  if (isCashOnClinic) {
    // Dispatch real-time booking confirmation notifications for Cash on Clinic
    notifyAppointmentChanged(appointment, 'booked', {
      title: 'New Clinic Appointment (Cash on Clinic)',
      body: `${patient?.name || 'A patient'} booked a clinic visit for ${date} at ${startTime}. Payment of ₹${fee} to be collected at clinic.`,
    });

    notify({
      userId: req.user._id,
      title: 'Appointment Booked (Cash on Clinic)',
      body: `Your appointment with Dr. ${doctor.name} on ${date} at ${startTime} is confirmed. Please pay ₹${fee} in cash during your clinic visit.`,
      data: { type: 'appointment_booked', appointmentId: String(appointment._id) },
    });

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Appointment confirmed — please pay at clinic during visit',
      data: { appointment, paymentMethod: 'cash_on_clinic' },
    });
  }

  // Online flow: slot is held pending payment gateway confirmation
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Slot reserved — complete payment to confirm',
    data: { appointment, holdExpiresAt: appointment.holdExpiresAt },
  });
});

// ─── PATCH /api/v1/appointments/:id/release ───────────────────────────────────
// Frees a slot that was held for payment but not paid (user cancelled/closed the
// checkout). Only affects unpaid pending holds; a paid booking is never released
// here. Idempotent — safe to call multiple times.
export const releaseAppointmentHold = asyncHandler(async (req, res) => {
  const appointment = await Appointment.findOne({ _id: req.params.id, userId: req.user._id });
  if (!appointment) throw ApiError.notFound('Appointment not found');

  // Never release something the user already paid for.
  if (appointment.paymentStatus === 'paid') {
    return sendSuccess(res, { message: 'Booking is already paid — nothing to release', data: { appointment } });
  }

  if (appointment.status === 'pending_payment') {
    appointment.status = 'cancelled';
    appointment.holdsSlot = false;
    appointment.cancellation = { reason: 'Payment not completed', by: 'user', at: new Date() };
    await appointment.save();
  }

  return sendSuccess(res, { message: 'Slot released', data: { appointment } });
});

// ─── GET /api/v1/appointments/upcoming ────────────────────────────────────────
export const getUpcoming = asyncHandler(async (req, res) => {
  const appointments = await Appointment.find({
    userId: req.user._id,
    status: { $in: ACTIVE_STATUSES },
    scheduledAt: { $gte: new Date() },
  }).sort({ scheduledAt: 1 }).limit(50).lean();

  return sendSuccess(res, { message: 'Upcoming appointments', data: { appointments } });
});

// ─── GET /api/v1/appointments ─────────────────────────────────────────────────
export const getAppointments = asyncHandler(async (req, res) => {
  const { page, limit, status, filter } = req.query;

  const query = { userId: req.user._id };
  if (status) query.status = status;
  if (filter === 'upcoming') { query.status = { $in: ACTIVE_STATUSES }; query.scheduledAt = { $gte: new Date() }; }
  else if (filter === 'past') { query.scheduledAt = { $lt: new Date() }; }

  const skip = (page - 1) * limit;
  const [appointments, total] = await Promise.all([
    Appointment.find(query).sort({ scheduledAt: -1 }).skip(skip).limit(limit).lean(),
    Appointment.countDocuments(query),
  ]);

  return sendSuccess(res, {
    message: 'Appointments fetched',
    data: { appointments, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/appointments/:id ─────────────────────────────────────────────
export const getAppointmentById = asyncHandler(async (req, res) => {
  const appointment = await Appointment.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!appointment) throw ApiError.notFound('Appointment not found');
  return sendSuccess(res, { data: { appointment } });
});

// ─── PATCH /api/v1/appointments/:id/cancel ────────────────────────────────────
export const cancelAppointment = asyncHandler(async (req, res) => {
  const appointment = await Appointment.findOne({ _id: req.params.id, userId: req.user._id });
  if (!appointment) throw ApiError.notFound('Appointment not found');

  if (!ACTIVE_STATUSES.includes(appointment.status)) {
    throw ApiError.badRequest(`A '${appointment.status}' appointment cannot be cancelled`);
  }

  appointment.status = 'cancelled';
  appointment.holdsSlot = false; // free the slot for others
  appointment.cancellation = { reason: req.body?.reason || 'Cancelled by user', by: 'user', at: new Date() };
  await appointment.save();

  notifyAppointmentChanged(appointment, 'cancelled', { title: 'Appointment cancelled', body: 'A patient cancelled their appointment.' });

  return sendSuccess(res, { message: 'Appointment cancelled', data: { appointment } });
});

// ─── PATCH /api/v1/appointments/:id/reschedule ────────────────────────────────
export const rescheduleAppointment = asyncHandler(async (req, res) => {
  const { date, startTime } = req.body;

  const appointment = await Appointment.findOne({ _id: req.params.id, userId: req.user._id });
  if (!appointment) throw ApiError.notFound('Appointment not found');
  if (!ACTIVE_STATUSES.includes(appointment.status)) {
    throw ApiError.badRequest(`A '${appointment.status}' appointment cannot be rescheduled`);
  }

  const doctor = await getBookableDoctor(appointment.doctorId);
  const { onLeave, slots } = resolveSlots(doctor, date);
  if (onLeave) throw ApiError.badRequest('Doctor is on leave on this date');

  const slot = slots.find((s) => s.startTime === startTime);
  if (!slot) throw ApiError.badRequest('Selected time is not an available slot');

  // Slot must be free (ignoring this appointment itself). Release stale holds
  // first, then treat any live hold or confirmed booking as taken.
  await releaseExpiredHolds(appointment.doctorId, date, startTime);
  const clash = await Appointment.findOne({
    _id: { $ne: appointment._id },
    doctorId: appointment.doctorId, dateKey: date, startTime, ...occupiesSlotFilter(),
  });
  if (clash) throw ApiError.conflict('That slot is already booked. Please pick another.');

  appointment.rescheduledFrom = { dateKey: appointment.dateKey, startTime: appointment.startTime, at: new Date() };
  appointment.date        = new Date(`${date}T00:00:00.000Z`);
  appointment.dateKey     = date;
  appointment.startTime   = startTime;
  appointment.endTime     = slot.endTime;
  appointment.scheduledAt = scheduledAtFrom(date, startTime);

  try {
    await appointment.save();
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('That slot is already booked. Please pick another.');
    throw err;
  }

  notifyAppointmentChanged(appointment, 'rescheduled', { title: 'Appointment rescheduled', body: 'A patient rescheduled their appointment.' });

  return sendSuccess(res, { message: 'Appointment rescheduled', data: { appointment } });
});
