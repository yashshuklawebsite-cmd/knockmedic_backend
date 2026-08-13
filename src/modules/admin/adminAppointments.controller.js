import Appointment, { ACTIVE_STATUSES } from '../appointment/appointment.model.js';
import Doctor from '../doctor/doctor.model.js';
import User from '../user/user.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import {
  generateDaySlots, dayNameFromKey, scheduledAtFrom,
  todayKey, nowMinutesUTC, toMinutes,
} from '../../utils/time.util.js';

/**
 * GET /api/v1/admin/appointments
 * List & search all appointments across the system with filtering and pagination.
 */
export const getAdminAppointments = asyncHandler(async (req, res) => {
  const {
    page = 1,
    limit = 10,
    status,
    doctorId,
    search,
    startDate,
    endDate,
    sortBy = 'scheduledAt',
    sortOrder = 'desc',
  } = req.query;

  const query = {};

  if (status && status !== 'all') {
    query.status = status;
  }

  if (doctorId) {
    query.doctorId = doctorId;
  }

  if (startDate || endDate) {
    query.dateKey = {};
    if (startDate) query.dateKey.$gte = startDate;
    if (endDate) query.dateKey.$lte = endDate;
  }

  if (search) {
    const searchRegex = new RegExp(search, 'i');
    query.$or = [
      { doctorName: searchRegex },
      { specialization: searchRegex },
      { clinicName: searchRegex },
      { 'patient.name': searchRegex },
      { 'patient.phone': searchRegex },
    ];
  }

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;
  const sortDirection = sortOrder === 'asc' ? 1 : -1;

  const [appointments, total] = await Promise.all([
    Appointment.find(query)
      .populate('userId', 'name email phone avatar')
      .populate('doctorId', 'name email phone specialization clinicName fees')
      .sort({ [sortBy]: sortDirection })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Appointment.countDocuments(query),
  ]);

  return sendSuccess(res, {
    message: 'Admin appointments retrieved successfully',
    data: {
      appointments,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * GET /api/v1/admin/appointments/:id
 * Retrieve full details of a specific appointment.
 */
export const getAdminAppointmentById = asyncHandler(async (req, res) => {
  const appointment = await Appointment.findById(req.params.id)
    .populate('userId', 'name email phone avatar dateOfBirth gender medicalInfo')
    .populate('doctorId', 'name email phone specialization clinicName clinicAddress fees profilePhoto')
    .populate('referralId')
    .lean();

  if (!appointment) {
    throw ApiError.notFound('Appointment not found');
  }

  return sendSuccess(res, {
    message: 'Appointment details fetched',
    data: { appointment },
  });
});

/**
 * PATCH /api/v1/admin/appointments/:id/cancel
 * Admin manual cancellation of an appointment.
 */
export const adminCancelAppointment = asyncHandler(async (req, res) => {
  const { reason = 'Cancelled by administrator' } = req.body;

  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) {
    throw ApiError.notFound('Appointment not found');
  }

  if (appointment.status === 'cancelled') {
    throw ApiError.badRequest('Appointment is already cancelled');
  }

  const wasPaid = appointment.paymentStatus === 'paid';

  appointment.status = 'cancelled';
  appointment.holdsSlot = false;
  appointment.cancellation = {
    reason,
    by: 'system',
    at: new Date(),
  };

  if (wasPaid) {
    // Note: Payment gateway automated refund is not wired up yet.
    // Flag in record that manual refund processing is required.
    appointment.paymentStatus = 'refunded';
  }

  await appointment.save();

  return sendSuccess(res, {
    message: wasPaid
      ? 'Appointment cancelled. Payment marked as refunded (manual processing note attached).'
      : 'Appointment cancelled successfully.',
    data: {
      appointment,
      refundNotice: wasPaid
        ? 'Payment gateway automated refund flow is not wired up yet — please process manual refund if needed.'
        : null,
    },
  });
});

/**
 * PATCH /api/v1/admin/appointments/:id/reschedule
 * Admin manual rescheduling of an appointment date/time slot.
 */
export const adminRescheduleAppointment = asyncHandler(async (req, res) => {
  const { date, startTime } = req.body;

  if (!date || !startTime) {
    throw ApiError.badRequest('Date and startTime are required');
  }

  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) {
    throw ApiError.notFound('Appointment not found');
  }

  if (appointment.status === 'cancelled' || appointment.status === 'completed') {
    throw ApiError.badRequest(`Cannot reschedule an appointment that is ${appointment.status}`);
  }

  const doctor = await Doctor.findById(appointment.doctorId);
  if (!doctor) {
    throw ApiError.notFound('Associated doctor record not found');
  }

  // Double booking check
  const clash = await Appointment.findOne({
    _id: { $ne: appointment._id },
    doctorId: doctor._id,
    dateKey: date,
    startTime,
    status: { $in: ['booked', 'confirmed', 'pending_payment'] },
  });

  if (clash) {
    throw ApiError.conflict('The selected slot is already booked for this doctor');
  }

  appointment.rescheduledFrom = {
    dateKey: appointment.dateKey,
    startTime: appointment.startTime,
    at: new Date(),
  };

  appointment.date = new Date(`${date}T00:00:00.000Z`);
  appointment.dateKey = date;
  appointment.startTime = startTime;
  appointment.scheduledAt = scheduledAtFrom(date, startTime);
  if (appointment.status === 'pending_payment') {
    appointment.status = 'booked';
  }

  await appointment.save();

  return sendSuccess(res, {
    message: 'Appointment rescheduled successfully by admin',
    data: { appointment },
  });
});
