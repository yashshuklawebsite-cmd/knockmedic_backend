import Withdrawal from '../doctor/withdrawal.model.js';
import { transitionWithdrawal } from './payout.service.js';
import { sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';

// GET /api/v1/payouts/withdrawals?status=&ownerType=&page=  (admin)
export const listAllWithdrawals = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.ownerType) filter.ownerType = req.query.ownerType;

  const skip = (page - 1) * limit;
  const [withdrawals, total] = await Promise.all([
    Withdrawal.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Withdrawal.countDocuments(filter),
  ]);
  return sendSuccess(res, { data: { withdrawals, pagination: buildPaginationMeta(total, page, limit) } });
});

// PATCH /api/v1/payouts/withdrawals/:id/status  (admin)  { status, failureReason? }
export const adminTransitionWithdrawal = asyncHandler(async (req, res) => {
  const w = await transitionWithdrawal(req.params.id, req.body, req.user._id);
  return sendSuccess(res, { message: `Withdrawal ${w.status}`, data: { withdrawal: w } });
});
