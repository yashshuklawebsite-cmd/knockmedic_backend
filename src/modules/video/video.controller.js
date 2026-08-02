import crypto from 'crypto';
import VideoSession from './videoSession.model.js';
import Appointment, { ACTIVE_STATUSES } from '../appointment/appointment.model.js';
import Doctor from '../doctor/doctor.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { notify } from '../notification/notification.service.js';

const JITSI_DOMAIN = process.env.JITSI_DOMAIN || 'meet.jit.si';
const buildRoom = (apptId) => `km-${apptId}-${crypto.randomBytes(4).toString('hex')}`;
const buildUrl  = (room) => `https://${JITSI_DOMAIN}/${room}`;

// Loads the caller's appointment and ensures it's a joinable video consult.
const loadVideoAppointment = async (appointmentId, userId) => {
  const appt = await Appointment.findOne({ _id: appointmentId, userId });
  if (!appt) throw ApiError.notFound('Appointment not found');
  if (appt.consultationMode !== 'video') throw ApiError.badRequest('This appointment is not a video consultation');
  if (!ACTIVE_STATUSES.includes(appt.status)) throw ApiError.badRequest(`Cannot start video for a '${appt.status}' appointment`);
  return appt;
};

const videoPayload = (session, displayName) => ({
  provider: 'jitsi',
  domain:   JITSI_DOMAIN,
  roomName: session.roomName,
  joinUrl:  session.joinUrl,
  displayName,
});

// ─── POST /api/v1/video/:appointmentId/start ──────────────────────────────────
// Creates (or reuses) the room for a video appointment and marks it active.
export const startSession = asyncHandler(async (req, res) => {
  const appt = await loadVideoAppointment(req.params.appointmentId, req.user._id);

  let session = await VideoSession.findOne({ appointmentId: appt._id });
  if (!session) {
    const roomName = buildRoom(appt._id);
    session = await VideoSession.create({
      appointmentId: appt._id,
      userId:        req.user._id,
      doctorId:      appt.doctorId,
      doctorName:    appt.doctorName,
      roomName,
      joinUrl:       buildUrl(roomName),
    });
  }

  if (session.status !== 'active') {
    session.status = 'active';
    if (!session.startedAt) session.startedAt = new Date();
    await session.save();
  }

  notify({
    userId: req.user._id,
    title: 'Video consultation ready',
    body: `Your video consultation with ${appt.doctorName || 'the doctor'} is ready to join.`,
    type: 'appointment',
    data: { screen: 'VideoConsultationScreen', appointmentId: String(appt._id) },
    relatedId: appt._id,
    relatedModel: 'Appointment',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Video session ready',
    data: { session, video: videoPayload(session, appt.patient?.name || req.user.name) },
  });
});

// ─── GET /api/v1/video/:appointmentId ─────────────────────────────────────────
export const getSession = asyncHandler(async (req, res) => {
  const session = await VideoSession.findOne({ appointmentId: req.params.appointmentId, userId: req.user._id }).lean();
  if (!session) throw ApiError.notFound('No video session for this appointment yet');
  return sendSuccess(res, { data: { session, video: videoPayload(session, req.user.name) } });
});

// ─── POST /api/v1/video/:appointmentId/end ────────────────────────────────────
export const endSession = asyncHandler(async (req, res) => {
  const session = await VideoSession.findOne({ appointmentId: req.params.appointmentId, userId: req.user._id });
  if (!session) throw ApiError.notFound('No video session for this appointment');

  if (session.status !== 'ended') {
    session.status = 'ended';
    session.endedAt = new Date();
    session.durationSeconds = session.startedAt ? Math.round((session.endedAt - session.startedAt) / 1000) : 0;
    await session.save();
  }

  return sendSuccess(res, { message: 'Video session ended', data: { session } });
});

// ══ Doctor side ═══════════════════════════════════════════════════════════════
// The endpoints above are scoped to the booking patient (userId). These resolve
// the caller's Doctor profile instead and share the SAME VideoSession/room, so
// doctor and patient meet in one Jitsi room. Not a parallel system.

const loadDoctorVideoAppointment = async (appointmentId, userId) => {
  const doctor = await Doctor.findOne({ userId }).select('_id name').lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  const appt = await Appointment.findOne({ _id: appointmentId, doctorId: doctor._id });
  if (!appt) throw ApiError.notFound('Appointment not found');
  if (appt.consultationMode !== 'video') throw ApiError.badRequest('This appointment is not a video consultation');
  if (!ACTIVE_STATUSES.includes(appt.status)) throw ApiError.badRequest(`Cannot start video for a '${appt.status}' appointment`);
  return { appt, doctor };
};

// ─── POST /api/v1/video/doctor/:appointmentId/start ───────────────────────────
// Doctor creates (or reuses) the room and marks it active, then pings the patient.
export const startDoctorSession = asyncHandler(async (req, res) => {
  const { appt, doctor } = await loadDoctorVideoAppointment(req.params.appointmentId, req.user._id);

  let session = await VideoSession.findOne({ appointmentId: appt._id });
  if (!session) {
    const roomName = buildRoom(appt._id);
    session = await VideoSession.create({
      appointmentId: appt._id,
      userId:        appt.userId,        // the patient owns the session record
      doctorId:      appt.doctorId,
      doctorName:    appt.doctorName || doctor.name,
      roomName,
      joinUrl:       buildUrl(roomName),
    });
  }

  if (session.status !== 'active') {
    session.status = 'active';
    if (!session.startedAt) session.startedAt = new Date();
    await session.save();
  }

  // Tell the patient the doctor is in the room and it's time to join.
  notify({
    userId: appt.userId,
    title: 'Doctor is ready for your video consult',
    body: `Dr. ${appt.doctorName || doctor.name} has started your video consultation. Tap to join.`,
    type: 'appointment',
    data: { screen: 'VideoConsultationScreen', appointmentId: String(appt._id), kind: 'video_ready' },
    relatedId: appt._id,
    relatedModel: 'Appointment',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Video session ready',
    data: { session, video: videoPayload(session, `Dr. ${doctor.name}`) },
  });
});

// ─── GET /api/v1/video/doctor/:appointmentId ──────────────────────────────────
export const getDoctorSession = asyncHandler(async (req, res) => {
  const { appt, doctor } = await loadDoctorVideoAppointment(req.params.appointmentId, req.user._id);
  const session = await VideoSession.findOne({ appointmentId: appt._id }).lean();
  if (!session) throw ApiError.notFound('No video session for this appointment yet');
  return sendSuccess(res, { data: { session, video: videoPayload(session, `Dr. ${doctor.name}`) } });
});

// ─── POST /api/v1/video/doctor/:appointmentId/end ─────────────────────────────
export const endDoctorSession = asyncHandler(async (req, res) => {
  const { appt } = await loadDoctorVideoAppointment(req.params.appointmentId, req.user._id);
  const session = await VideoSession.findOne({ appointmentId: appt._id });
  if (!session) throw ApiError.notFound('No video session for this appointment');
  if (session.status !== 'ended') {
    session.status = 'ended';
    session.endedAt = new Date();
    session.durationSeconds = session.startedAt ? Math.round((session.endedAt - session.startedAt) / 1000) : 0;
    await session.save();
  }
  return sendSuccess(res, { message: 'Video session ended', data: { session } });
});

// ─── GET /api/v1/video ────────────────────────────────────────────────────────
export const listSessions = asyncHandler(async (req, res) => {
  const page = Number(req.query.page) || 1;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const skip = (page - 1) * limit;

  const [sessions, total] = await Promise.all([
    VideoSession.find({ userId: req.user._id }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    VideoSession.countDocuments({ userId: req.user._id }),
  ]);

  return sendSuccess(res, { message: 'Video sessions', data: { sessions, pagination: buildPaginationMeta(total, page, limit) } });
});
