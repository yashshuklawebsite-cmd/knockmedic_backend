import express from 'express';
import {
  listNotifications, getUnreadCount, markRead, markAllRead,
  deleteNotification, registerFcmToken, sendTestNotification,
} from './notification.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import {
  listNotificationsQuerySchema, fcmTokenSchema, testNotificationSchema,
} from './notification.validation.js';

const router = express.Router();

router.use(verifyJWT);

// Static paths before '/:id'
router.get('/',             validate(listNotificationsQuerySchema, 'query'), listNotifications);
router.get('/unread-count', getUnreadCount);
router.patch('/read-all',   markAllRead);
router.patch('/fcm-token',  validate(fcmTokenSchema), registerFcmToken);
router.post('/test',        validate(testNotificationSchema), sendTestNotification);

router.patch('/:id/read', validate(mongoIdSchema('id'), 'params'), markRead);
router.delete('/:id',     validate(mongoIdSchema('id'), 'params'), deleteNotification);

export default router;
