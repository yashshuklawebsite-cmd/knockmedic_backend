import { SupportThread, SupportMessage } from './support.model.js';
import Doctor from '../doctor/doctor.model.js';
import User from '../user/user.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { notify } from '../notification/notification.service.js';
import { emitToUser } from '../../config/socket.js';

const preview = (text, atts) =>
  (text && text.trim()) ? text.trim().slice(0, 120) : (atts?.length ? '📎 Attachment' : '');

const myDoctor = async (userId) => {
  const doctor = await Doctor.findOne({ userId }).select('_id name userId').lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  return doctor;
};

// Fan out a socket event + persistent notification to every admin user.
const alertAdmins = async ({ title, body, threadId }) => {
  const admins = await User.find({ role: 'admin' }).select('_id').lean();
  admins.forEach((a) => {
    emitToUser(String(a._id), 'support:message', { scope: 'admin', threadId: String(threadId) });
    notify({
      userId: a._id, title, body, type: 'system',
      relatedId: threadId, relatedModel: 'SupportThread',
      data: { kind: 'support', scope: 'admin', threadId: String(threadId) },
    });
  });
};

// ── Doctor side ───────────────────────────────────────────────────────────────

// GET /api/v1/support/thread — the doctor's own thread + messages (marks admin msgs read).
export const getMyThread = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const thread = await SupportThread.findOne({ doctorId: doctor._id });
  if (!thread) return sendSuccess(res, { data: { thread: null, messages: [] } });

  const messages = await SupportMessage.find({ threadId: thread._id }).sort({ createdAt: 1 }).lean();

  if (thread.unreadCountForDoctor > 0) {
    await SupportMessage.updateMany(
      { threadId: thread._id, senderType: 'admin', readAt: null },
      { $set: { readAt: new Date() } }
    );
    thread.unreadCountForDoctor = 0;
    await thread.save();
  }
  return sendSuccess(res, { data: { thread, messages } });
});

// POST /api/v1/support/thread/messages — doctor sends a message (auto-creates thread).
export const sendDoctorMessage = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const { message, attachments } = req.body;

  let thread = await SupportThread.findOne({ doctorId: doctor._id });
  if (!thread) {
    thread = await SupportThread.create({
      doctorId: doctor._id, doctorUserId: doctor.userId, doctorName: doctor.name,
    });
  }

  const msg = await SupportMessage.create({
    threadId: thread._id, senderId: req.user._id, senderType: 'doctor',
    message: message?.trim(), attachments: attachments || [],
  });

  thread.lastMessageAt = new Date();
  thread.lastMessagePreview = preview(message, attachments);
  thread.unreadCountForAdmin += 1;
  thread.status = 'open';
  await thread.save();

  await alertAdmins({
    title: 'New support message',
    body: `Dr. ${doctor.name} sent a support message.`,
    threadId: thread._id,
  });

  return sendSuccess(res, { statusCode: 201, message: 'Message sent', data: { message: msg, thread } });
});

// ── Admin side (requireRole('admin')) ────────────────────────────────────────

// GET /api/v1/support/admin/threads — all doctor threads, most-recent first.
export const listThreads = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const threads = await SupportThread.find(filter).sort({ lastMessageAt: -1 }).limit(200).lean();
  return sendSuccess(res, { data: { threads } });
});

// GET /api/v1/support/admin/threads/:threadId — messages (marks doctor msgs read).
export const getThreadForAdmin = asyncHandler(async (req, res) => {
  const thread = await SupportThread.findById(req.params.threadId);
  if (!thread) throw ApiError.notFound('Thread not found');
  const messages = await SupportMessage.find({ threadId: thread._id }).sort({ createdAt: 1 }).lean();

  if (thread.unreadCountForAdmin > 0) {
    await SupportMessage.updateMany(
      { threadId: thread._id, senderType: 'doctor', readAt: null },
      { $set: { readAt: new Date() } }
    );
    thread.unreadCountForAdmin = 0;
    await thread.save();
  }
  return sendSuccess(res, { data: { thread, messages } });
});

// POST /api/v1/support/admin/threads/:threadId/messages — admin replies to the doctor.
export const sendAdminReply = asyncHandler(async (req, res) => {
  const thread = await SupportThread.findById(req.params.threadId);
  if (!thread) throw ApiError.notFound('Thread not found');
  const { message, attachments } = req.body;

  const msg = await SupportMessage.create({
    threadId: thread._id, senderId: req.user._id, senderType: 'admin',
    message: message?.trim(), attachments: attachments || [],
  });

  thread.lastMessageAt = new Date();
  thread.lastMessagePreview = preview(message, attachments);
  thread.unreadCountForDoctor += 1;
  thread.status = 'open';
  await thread.save();

  // Live push + persistent bell notification to the doctor.
  emitToUser(String(thread.doctorUserId), 'support:message', { scope: 'doctor', threadId: String(thread._id) });
  notify({
    userId: thread.doctorUserId,
    title: 'KnockMedic Support replied',
    body: preview(message, attachments) || 'You have a new reply from support.',
    type: 'system',
    relatedId: thread._id, relatedModel: 'SupportThread',
    data: { kind: 'support', scope: 'doctor', threadId: String(thread._id) },
  });

  return sendSuccess(res, { statusCode: 201, message: 'Reply sent', data: { message: msg, thread } });
});

// PATCH /api/v1/support/admin/threads/:threadId/resolve — toggle open/resolved.
export const setThreadStatus = asyncHandler(async (req, res) => {
  const thread = await SupportThread.findById(req.params.threadId);
  if (!thread) throw ApiError.notFound('Thread not found');
  thread.status = req.body.status === 'open' ? 'open' : 'resolved';
  await thread.save();
  return sendSuccess(res, { message: `Thread ${thread.status}`, data: { thread } });
});
