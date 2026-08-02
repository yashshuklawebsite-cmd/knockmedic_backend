import express from 'express';
import { unifiedSearch } from './search.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { searchRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { searchQuerySchema } from './search.validation.js';

const router = express.Router();

router.use(verifyJWT);

router.get('/', searchRateLimiter, validate(searchQuerySchema, 'query'), unifiedSearch);

export default router;
