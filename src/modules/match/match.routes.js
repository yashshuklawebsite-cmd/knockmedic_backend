import express from 'express';
import { matchDoctors } from './match.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { searchRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { matchQuerySchema } from './match.validation.js';

const router = express.Router();
router.use(verifyJWT);
router.get('/doctors', searchRateLimiter, validate(matchQuerySchema, 'query'), matchDoctors);
export default router;
