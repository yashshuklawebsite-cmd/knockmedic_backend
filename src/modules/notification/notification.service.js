import { getMessaging } from 'firebase-admin/messaging';
import Notification from './notification.model.js';
import User from '../user/user.model.js';
import { emitToUser } from '../../config/socket.js';
import logger from '../../utils/logger.js';

// FCM data payload values must all be strings.
const stringifyData = (obj = {}) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));

// Send an FCM push to a user's device (best effort; clears dead tokens).
const sendPush = async (userId, { title, body, data, type }) => {
  let token;
  try {
    const user = await User.findById(userId).select('fcmToken').lean();
    token = user?.fcmToken;
    if (!token) return;

    await getMessaging().send({
      token,
      notification: { title, body },
      data: { type: String(type || 'general'), ...stringifyData(data) },
      android: { priority: 'high' },
      apns: { payload: { aps: { sound: 'default' } } },
    });
  } catch (e) {
    const code = e.code || e.errorInfo?.code;
    if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
      await User.updateOne({ _id: userId }, { $unset: { fcmToken: '' } }).catch(() => {});
    }
    logger.warn(`FCM push failed for ${userId}: ${e.message}`);
  }
};

/**
 * Create an in-app notification, deliver it live over Socket.io, and push via FCM.
 * Reusable by any module (appointments, labs, payments, …).
 */
export const createNotification = async ({
  userId, title, body = '', type = 'general', data = {}, relatedId = null, relatedModel = null, push = true,
}) => {
  const notification = await Notification.create({ userId, title, body, type, data, relatedId, relatedModel });

  // Real-time in-app delivery (if the user has a live socket)
  try { emitToUser(String(userId), 'notification:new', notification.toObject()); } catch { /* ignore */ }

  // Push notification (don't block on it)
  if (push) { sendPush(userId, { title, body, data, type }).catch(() => {}); }

  return notification;
};

// Fire-and-forget helper for non-critical paths (never throws to the caller).
export const notify = (payload) => createNotification(payload).catch((e) => logger.warn(`notify failed: ${e.message}`));
