import Referral from './referral.model.js';
import Doctor from '../doctor/doctor.model.js';
import Appointment from '../appointment/appointment.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import * as referralService from './referral.service.js';

const myDoctor = async (userId) => {
  const doctor = await Doctor.findOne({ userId }).lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  return doctor;
};

// POST /api/v1/referrals/doctor — refer an appointment's patient onward.
export const createReferral = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const { appointmentId, targetType, targetId, targetName, reason, note, attachments } = req.body;

  const appt = await Appointment.findOne({ _id: appointmentId, doctorId: doctor._id }).lean();
  if (!appt) throw ApiError.notFound('Appointment not found');

  const referral = await referralService.createReferral(doctor, {
    appointmentId: appt._id,
    userId: appt.userId,
    targetType,
    targetId,
    targetName,
    patient: { name: appt.patient?.name, age: appt.patient?.age, gender: appt.patient?.gender },
    note: note ?? reason,
    attachments,
  });

  return sendSuccess(res, { statusCode: 201, message: 'Referral created', data: { referral } });
});

// GET /api/v1/referrals/doctor?appointmentId= — referrals attached to an appointment.
export const listDoctorReferrals = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const filter = { fromDoctorId: doctor._id };
  if (req.query.appointmentId) filter.appointmentId = req.query.appointmentId;

  const referrals = await Referral.find(filter).sort({ createdAt: -1 }).limit(50).lean();
  return sendSuccess(res, { data: { referrals } });
});

// GET /api/v1/referrals/doctor/search-targets?q= — verified doctors to refer to.
export const searchTargets = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const results = await referralService.searchTargets(doctor._id, req.query.q || '');
  return sendSuccess(res, { data: { results } });
});

// GET /api/v1/referrals/doctor/sent?status= — referrals this doctor made.
export const listSent = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  await referralService.expireStale({ fromDoctorId: doctor._id });
  const filter = { fromDoctorId: doctor._id };
  if (req.query.status) filter.status = req.query.status;
  const referrals = await Referral.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  return sendSuccess(res, { data: { referrals } });
});

// GET /api/v1/referrals/doctor/received?status= — referrals sent TO this doctor.
export const listReceived = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  await referralService.expireStale({ targetType: 'doctor', targetId: doctor._id });
  const filter = { targetType: 'doctor', targetId: doctor._id };
  if (req.query.status) filter.status = req.query.status;
  const referrals = await Referral.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  return sendSuccess(res, { data: { referrals } });
});

// PATCH /api/v1/referrals/doctor/:id/respond  { action: accept|decline }
export const respondToReferral = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const { action } = req.body;
  const referral = await referralService.respondToReferral(req.params.id, doctor._id, action);
  return sendSuccess(res, { message: `Referral ${referral.status}`, data: { referral } });
});
