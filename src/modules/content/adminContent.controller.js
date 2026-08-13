import { getMessaging } from 'firebase-admin/messaging';
import User from '../user/user.model.js';
import Banner from './banner.model.js';
import NotificationLog from './notificationLog.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import logger from '../../utils/logger.js';

/**
 * POST /api/v1/admin/notifications/send
 * Broadcast push notification to all users or target segment via FCM.
 */
export const sendAdminNotification = asyncHandler(async (req, res) => {
  const { title, body, target = 'all' } = req.body;

  if (!title || !body) {
    throw ApiError.badRequest('Notification title and body are required');
  }

  // Find all users with active FCM tokens
  const usersWithTokens = await User.find({ fcmToken: { $exists: true, $ne: null } })
    .select('fcmToken')
    .lean();

  const tokens = Array.from(new Set(usersWithTokens.map((u) => u.fcmToken).filter(Boolean)));
  let recipientCount = tokens.length;

  if (tokens.length > 0) {
    try {
      // Firebase Admin Multicast Messaging (sendEachForMulticast)
      const messaging = getMessaging();
      const response = await messaging.sendEachForMulticast({
        tokens,
        notification: { title, body },
        android: { priority: 'high' },
        apns: { payload: { aps: { sound: 'default' } } },
      });

      logger.info(`Admin FCM notification sent. Success: ${response.successCount}, Failures: ${response.failureCount}`);
      recipientCount = response.successCount;
    } catch (err) {
      logger.warn(`FCM Multicast send notice: ${err.message}`);
    }
  }

  // Log in NotificationLog model
  const log = await NotificationLog.create({
    title,
    body,
    target,
    recipientCount,
    sentBy: req.user._id,
    sentByName: req.user.name || 'Admin',
    status: 'sent',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: `Push notification sent successfully to ${recipientCount} user device(s)`,
    data: { log },
  });
});

/**
 * GET /api/v1/admin/notifications/history
 * Paginated history log of sent push notifications.
 */
export const getAdminNotificationHistory = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10 } = req.query;

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;

  const [logs, total] = await Promise.all([
    NotificationLog.find()
      .populate('sentBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    NotificationLog.countDocuments(),
  ]);

  return sendSuccess(res, {
    message: 'Notification history fetched',
    data: {
      logs,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * GET /api/v1/admin/banners
 * List all promotional banners.
 */
export const getAdminBanners = asyncHandler(async (req, res) => {
  const banners = await Banner.find().sort({ order: 1, createdAt: -1 }).lean();

  return sendSuccess(res, {
    message: 'Banners fetched successfully',
    data: { banners },
  });
});

/**
 * POST /api/v1/admin/banners
 * Create new promo banner.
 */
export const createAdminBanner = asyncHandler(async (req, res) => {
  const { title, imageUrl, targetUrl = '', order = 0, isActive = true } = req.body;

  if (!title || !imageUrl) {
    throw ApiError.badRequest('Banner title and imageUrl are required');
  }

  const banner = await Banner.create({
    title,
    imageUrl,
    targetUrl,
    order: Number(order),
    isActive: Boolean(isActive),
    createdBy: req.user._id,
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Banner created successfully',
    data: { banner },
  });
});

/**
 * PATCH /api/v1/admin/banners/:id
 * Update banner details or active toggle.
 */
export const updateAdminBanner = asyncHandler(async (req, res) => {
  const banner = await Banner.findById(req.params.id);
  if (!banner) {
    throw ApiError.notFound('Banner not found');
  }

  const { title, imageUrl, targetUrl, order, isActive } = req.body;

  if (title !== undefined) banner.title = title;
  if (imageUrl !== undefined) banner.imageUrl = imageUrl;
  if (targetUrl !== undefined) banner.targetUrl = targetUrl;
  if (order !== undefined) banner.order = Number(order);
  if (isActive !== undefined) banner.isActive = Boolean(isActive);

  await banner.save();

  return sendSuccess(res, {
    message: 'Banner updated successfully',
    data: { banner },
  });
});

/**
 * DELETE /api/v1/admin/banners/:id
 * Delete banner.
 */
export const deleteAdminBanner = asyncHandler(async (req, res) => {
  const banner = await Banner.findByIdAndDelete(req.params.id);
  if (!banner) {
    throw ApiError.notFound('Banner not found');
  }

  return sendSuccess(res, {
    message: 'Banner deleted successfully',
  });
});
