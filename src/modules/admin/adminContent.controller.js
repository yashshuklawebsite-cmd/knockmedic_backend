import { getMessaging } from 'firebase-admin/messaging';
import User from '../user/user.model.js';
import Banner from '../content/banner.model.js';
import NotificationLog from '../content/notificationLog.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { logAdminAction } from './auditLogger.js';
import logger from '../../utils/logger.js';

const FCM_BATCH_SIZE = 500;

/**
 * POST /api/v1/admin/notifications/send
 * Broadcast push notification to all users or target segment via FCM in batches of 500.
 * Cleans up dead/expired device tokens and records delivery metrics.
 */
export const sendAdminNotification = asyncHandler(async (req, res) => {
  const { title, body, target = 'all' } = req.body;

  if (!title || !body) {
    throw ApiError.badRequest('Notification title and body are required');
  }

  // Segment user query
  const query = { fcmToken: { $exists: true, $ne: null, $ne: '' } };
  if (target === 'doctors') {
    query.role = 'doctor';
  } else if (target === 'patients') {
    query.role = 'patient';
  }

  // Find all users with active FCM tokens matching target
  const usersWithTokens = await User.find(query).select('_id fcmToken role').lean();
  const tokens = Array.from(new Set(usersWithTokens.map((u) => u.fcmToken).filter(Boolean)));
  const totalTargeted = tokens.length;

  if (tokens.length === 0) {
    // Record log entry for no active device tokens
    const log = await NotificationLog.create({
      title,
      body,
      target,
      recipientCount: 0,
      successCount: 0,
      failedCount: 0,
      totalTargetedCount: 0,
      sentBy: req.user._id,
      sentByName: req.user.name || 'Admin',
      status: 'no_tokens',
    });

    await logAdminAction({
      req,
      action: 'SEND_PUSH_NOTIFICATION',
      targetType: 'notification',
      targetId: log._id,
      details: { title, target, recipientCount: 0, status: 'no_tokens' },
    });

    return sendSuccess(res, {
      statusCode: 200,
      message: `No active registered device tokens found for target group '${target}'. (Note: Mobile apps must register fcmToken on login).`,
      data: {
        log,
        metrics: {
          totalTargeted: 0,
          successCount: 0,
          failedCount: 0,
          invalidTokensRemoved: 0,
        },
      },
    });
  }

  let totalSuccess = 0;
  let totalFailed = 0;
  const invalidTokens = new Set();

  // Process FCM multicast in 500-token batches
  for (let i = 0; i < tokens.length; i += FCM_BATCH_SIZE) {
    const batchTokens = tokens.slice(i, i + FCM_BATCH_SIZE);

    try {
      const messaging = getMessaging();
      const response = await messaging.sendEachForMulticast({
        tokens: batchTokens,
        notification: { title, body },
        android: { priority: 'high' },
        apns: { payload: { aps: { sound: 'default' } } },
      });

      totalSuccess += response.successCount;
      totalFailed += response.failureCount;

      // Identify dead / unregistered tokens for automatic cleanup
      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          const errCode = resp.error?.code;
          if (
            errCode === 'messaging/registration-token-not-registered' ||
            errCode === 'messaging/invalid-registration-token'
          ) {
            invalidTokens.add(batchTokens[idx]);
          }
        }
      });
    } catch (batchErr) {
      logger.error(`FCM Multicast batch error: ${batchErr.message}`);
      totalFailed += batchTokens.length;
    }
  }

  // Clean invalid/expired tokens out of MongoDB User documents
  let deadTokensRemovedCount = 0;
  if (invalidTokens.size > 0) {
    const deadArray = Array.from(invalidTokens);
    const updateResult = await User.updateMany(
      { fcmToken: { $in: deadArray } },
      { $unset: { fcmToken: '' } }
    );
    deadTokensRemovedCount = updateResult.modifiedCount;
    logger.info(`FCM Cleanup: Unset ${deadTokensRemovedCount} invalid/expired FCM tokens.`);
  }

  const overallStatus =
    totalFailed === 0
      ? 'sent'
      : totalSuccess > 0
        ? 'partial_failure'
        : 'failed';

  // Record in NotificationLog model
  const log = await NotificationLog.create({
    title,
    body,
    target,
    recipientCount: totalSuccess,
    successCount: totalSuccess,
    failedCount: totalFailed,
    totalTargetedCount: totalTargeted,
    sentBy: req.user._id,
    sentByName: req.user.name || 'Admin',
    status: overallStatus,
  });

  await logAdminAction({
    req,
    action: 'SEND_PUSH_NOTIFICATION',
    targetType: 'notification',
    targetId: log._id,
    details: {
      title,
      target,
      totalTargeted,
      successCount: totalSuccess,
      failedCount: totalFailed,
      deadTokensRemoved: deadTokensRemovedCount,
    },
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: `Push notification broadcast complete: ${totalSuccess} delivered successfully, ${totalFailed} failed.`,
    data: {
      log,
      metrics: {
        totalTargeted,
        successCount: totalSuccess,
        failedCount: totalFailed,
        invalidTokensRemoved: deadTokensRemovedCount,
      },
    },
  });
});

/**
 * GET /api/v1/admin/notifications/history
 * Paginated history log of sent push notifications with delivery metrics.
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

  await logAdminAction({
    req,
    action: 'CREATE_BANNER',
    targetType: 'banner',
    targetId: banner._id,
    details: { title, imageUrl },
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

  await logAdminAction({
    req,
    action: 'UPDATE_BANNER',
    targetType: 'banner',
    targetId: banner._id,
    details: { title: banner.title, isActive: banner.isActive },
  });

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

  await logAdminAction({
    req,
    action: 'DELETE_BANNER',
    targetType: 'banner',
    targetId: banner._id,
    details: { title: banner.title },
  });

  return sendSuccess(res, {
    message: 'Banner deleted successfully',
  });
});
