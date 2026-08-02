import express from 'express';
import {
  getMyThread, sendDoctorMessage,
  listThreads, getThreadForAdmin, sendAdminReply, setThreadStatus,
} from './support.controller.js';
import { verifyJWT, requireRole } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { sendMessageSchema, threadStatusSchema } from './support.validation.js';

const router = express.Router();
router.use(verifyJWT);

// Doctor side (own thread).
router.get('/thread', getMyThread);
router.post('/thread/messages', validate(sendMessageSchema), sendDoctorMessage);

// Admin side.
router.get('/admin/threads', requireRole('admin'), listThreads);
router.get('/admin/threads/:threadId', requireRole('admin'), validate(mongoIdSchema('threadId'), 'params'), getThreadForAdmin);
router.post('/admin/threads/:threadId/messages', requireRole('admin'), validate(mongoIdSchema('threadId'), 'params'), validate(sendMessageSchema), sendAdminReply);
router.patch('/admin/threads/:threadId/status', requireRole('admin'), validate(mongoIdSchema('threadId'), 'params'), validate(threadStatusSchema), setThreadStatus);

export default router;
