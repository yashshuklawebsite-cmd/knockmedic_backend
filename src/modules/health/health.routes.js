import express from 'express';
import { getHealthScore, getHistory } from './health.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';

const router = express.Router();
router.use(verifyJWT);
router.get('/', getHealthScore);
router.get('/history', getHistory);
export default router;
