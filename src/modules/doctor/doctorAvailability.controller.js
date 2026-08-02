import Doctor from './doctor.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

// GET /api/v1/doctors/availability
export const getAvailability = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id })
    .select('acceptingAppointments isOnline weeklySchedule videoSchedule consultationModes')
    .lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  return sendSuccess(res, {
    data: {
      acceptingAppointments: doctor.acceptingAppointments,
      isOnline: doctor.isOnline,
      consultationModes: doctor.consultationModes || { clinic: true, video: false, emergency: false },
      weeklySchedule: doctor.weeklySchedule || [],
      videoSchedule: doctor.videoSchedule || [],
    },
  });
});

// PATCH /api/v1/doctors/availability  { acceptingAppointments?, weeklySchedule? }
export const updateAvailability = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id });
  if (!doctor) throw ApiError.notFound('Doctor profile not found');

  if (typeof req.body.acceptingAppointments === 'boolean') {
    doctor.acceptingAppointments = req.body.acceptingAppointments;
  }
  if (Array.isArray(req.body.weeklySchedule)) {
    doctor.weeklySchedule = req.body.weeklySchedule;
  }
  if (Array.isArray(req.body.videoSchedule)) {
    doctor.videoSchedule = req.body.videoSchedule;
  }
  const cm = req.body.consultationModes;
  if (cm && typeof cm === 'object') {
    if (typeof cm.clinic === 'boolean') doctor.consultationModes.clinic = cm.clinic;
    if (typeof cm.video === 'boolean') doctor.consultationModes.video = cm.video;
    if (typeof cm.emergency === 'boolean') doctor.consultationModes.emergency = cm.emergency;
  }
  await doctor.save();

  return sendSuccess(res, {
    message: 'Availability updated',
    data: {
      acceptingAppointments: doctor.acceptingAppointments,
      consultationModes: doctor.consultationModes,
      weeklySchedule: doctor.weeklySchedule,
      videoSchedule: doctor.videoSchedule,
    },
  });
});
