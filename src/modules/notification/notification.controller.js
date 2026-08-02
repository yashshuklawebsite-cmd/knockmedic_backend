import Notification from './notification.model.js';
import User from '../user/user.model.js';
import { createNotification } from './notification.service.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';

// ─── GET /api/v1/notifications ────────────────────────────────────────────────
export const listNotifications = asyncHandler(async (req, res) => {
  const { page, limit, type, unread } = req.query;

  const filter = { userId: req.user._id };
  if (type) filter.type = type;
  if (unread != null) filter.isRead = !unread;

  const skip = (page - 1) * limit;
  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: req.user._id, isRead: false }),
  ]);

  return sendSuccess(res, {
    message: 'Notifications fetched',
    data: { notifications, unreadCount, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/notifications/unread-count ───────────────────────────────────
export const getUnreadCount = asyncHandler(async (req, res) => {
  const unreadCount = await Notification.countDocuments({ userId: req.user._id, isRead: false });
  return sendSuccess(res, { data: { unreadCount } });
});

// ─── PATCH /api/v1/notifications/:id/read ─────────────────────────────────────
export const markRead = asyncHandler(async (req, res) => {
  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.id, userId: req.user._id },
    { isRead: true, readAt: new Date() },
    { new: true },
  ).lean();
  if (!notification) throw ApiError.notFound('Notification not found');
  return sendSuccess(res, { message: 'Marked as read', data: { notification } });
});

// ─── PATCH /api/v1/notifications/read-all ─────────────────────────────────────
export const markAllRead = asyncHandler(async (req, res) => {
  const result = await Notification.updateMany(
    { userId: req.user._id, isRead: false },
    { isRead: true, readAt: new Date() },
  );
  return sendSuccess(res, { message: 'All marked as read', data: { modified: result.modifiedCount } });
});

// ─── DELETE /api/v1/notifications/:id ─────────────────────────────────────────
export const deleteNotification = asyncHandler(async (req, res) => {
  const result = await Notification.deleteOne({ _id: req.params.id, userId: req.user._id });
  if (result.deletedCount === 0) throw ApiError.notFound('Notification not found');
  return sendSuccess(res, { message: 'Notification deleted', data: {} });
});

// ─── PATCH /api/v1/notifications/fcm-token ────────────────────────────────────
// Register/refresh the device push token for the logged-in user.
export const registerFcmToken = asyncHandler(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $set: { fcmToken: req.body.fcmToken } });
  return sendSuccess(res, { message: 'Push token registered', data: {} });
});

// ─── POST /api/v1/notifications/test ──────────────────────────────────────────
// Sends a notification to yourself (persist + realtime + push) for testing.
export const sendTestNotification = asyncHandler(async (req, res) => {
  const { title, body, type } = req.body;
  const notification = await createNotification({
    userId: req.user._id, title, body, type, data: { test: true },
  });
  return sendSuccess(res, { statusCode: 201, message: 'Test notification sent', data: { notification } });
});
