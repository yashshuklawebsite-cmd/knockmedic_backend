import express from 'express';
import {
  listHospitals,
  getHospitalTypes,
  getNearbyHospitals,
  getHospitalById,
} from './hospital.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { searchRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { listHospitalsQuerySchema, nearbyHospitalsQuerySchema } from './hospital.validation.js';

const router = express.Router();

router.use(verifyJWT);

// Static paths declared BEFORE '/:id' so they aren't swallowed by it.
router.get('/types',  getHospitalTypes);
router.get('/nearby', searchRateLimiter, validate(nearbyHospitalsQuerySchema, 'query'), getNearbyHospitals);
router.get('/',       searchRateLimiter, validate(listHospitalsQuerySchema, 'query'),   listHospitals);
router.get('/:id',    validate(mongoIdSchema('id'), 'params'), getHospitalById);

export default router;
