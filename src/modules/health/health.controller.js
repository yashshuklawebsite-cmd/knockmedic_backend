import User from '../user/user.model.js';
import HealthScore from './healthScore.model.js';
import { sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { computeHealthScore } from './healthScore.service.js';

// ─── GET /api/v1/health-score ─────────────────────────────────────────────────
// Recomputes from the latest profile, stores a snapshot, returns the result.
export const getHealthScore = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('dateOfBirth medicalInfo').lean();
  const result = computeHealthScore(user || {});

  // Snapshot once per day to keep a trend without spamming the collection.
  const since = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const recent = await HealthScore.findOne({ userId: req.user._id, createdAt: { $gte: since } }).lean();
  if (!recent) {
    await HealthScore.create({ userId: req.user._id, score: result.score, band: result.band, bmi: result.bmi, age: result.age, factors: result.factors });
  }

  return sendSuccess(res, { message: 'Health score computed', data: result });
});

// ─── GET /api/v1/health-score/history ─────────────────────────────────────────
export const getHistory = asyncHandler(async (req, res) => {
  const history = await HealthScore.find({ userId: req.user._id })
    .sort({ createdAt: -1 }).limit(30).select('score band bmi createdAt').lean();
  return sendSuccess(res, { data: { history } });
});
