import express from 'express';
import { startSession, sendMessage, listSessions, getSession } from './triage.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { ensureGeminiConfigured } from '../../config/gemini.js';
import { startSessionSchema, messageSchema } from './triage.validation.js';

const router = express.Router();
router.use(verifyJWT);

router.post('/sessions', validate(startSessionSchema), startSession);
router.get('/sessions', listSessions);
router.get('/sessions/:id', validate(mongoIdSchema('id'), 'params'), getSession);
router.post('/sessions/:id/messages', ensureGeminiConfigured, validate(mongoIdSchema('id'), 'params'), validate(messageSchema), sendMessage);

export default router;
