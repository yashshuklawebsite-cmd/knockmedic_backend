import express from 'express';
import { checkDrugs, checkPrescription } from './drug.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';

const router = express.Router();
router.use(verifyJWT);
router.post('/', checkDrugs);
router.post('/prescription/:id', validate(mongoIdSchema('id'), 'params'), checkPrescription);
export default router;
