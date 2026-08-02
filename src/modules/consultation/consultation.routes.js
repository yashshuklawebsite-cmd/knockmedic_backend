import express from 'express';
import {
  createConsultation, listConsultations, getConsultationById,
  getMessages, postMessage, completeConsultation,
} from './consultation.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { createConsultationSchema, postMessageSchema, listConsultationsQuerySchema } from './consultation.validation.js';

const router = express.Router();

router.use(verifyJWT);

router.post('/',    validate(createConsultationSchema),               createConsultation);
router.get( '/',    validate(listConsultationsQuerySchema, 'query'),  listConsultations);

router.get( '/:id',          validate(mongoIdSchema('id'), 'params'), getConsultationById);
router.get( '/:id/messages', validate(mongoIdSchema('id'), 'params'), getMessages);
router.post('/:id/messages', validate(mongoIdSchema('id'), 'params'), validate(postMessageSchema), postMessage);
router.patch('/:id/complete', validate(mongoIdSchema('id'), 'params'), completeConsultation);

export default router;
