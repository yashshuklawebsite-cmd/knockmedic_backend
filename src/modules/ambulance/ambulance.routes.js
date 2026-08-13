import express from 'express';
import {
  getNearbyProviders, requestAmbulance, getMyRequests, getRequestById, cancelRequest, updateLiveLocation,
} from './ambulance.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { searchRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import {
  nearbyProvidersQuerySchema, createRequestSchema,
  requestHistoryQuerySchema, cancelRequestSchema,
} from './ambulance.validation.js';

const router = express.Router();

router.use(verifyJWT);

router.get('/nearby',   searchRateLimiter, validate(nearbyProvidersQuerySchema, 'query'), getNearbyProviders);
router.post('/request', validate(createRequestSchema), requestAmbulance);

router.get('/requests',     validate(requestHistoryQuerySchema, 'query'), getMyRequests);
router.get('/requests/:id', validate(mongoIdSchema('id'), 'params'),      getRequestById);
router.patch('/requests/:id/cancel', validate(mongoIdSchema('id'), 'params'), validate(cancelRequestSchema), cancelRequest);
router.patch('/requests/:id/location', validate(mongoIdSchema('id'), 'params'), updateLiveLocation);

export default router;
