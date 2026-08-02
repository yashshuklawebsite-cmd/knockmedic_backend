import Withdrawal, { ACTIVE_WITHDRAWAL_STATUSES } from '../doctor/withdrawal.model.js';
import Doctor from '../doctor/doctor.model.js';
import Lab from '../lab/lab.model.js';
import { ApiError } from '../../utils/apiError.js';
import { generateWithdrawalInvoice } from './payout.invoice.js';
import logger from '../../utils/logger.js';

const maskAccount = (acc) => (acc && acc.length > 4 ? `••••${acc.slice(-4)}` : (acc || null));

// Sum of withdrawals that still hold funds (requested/processing/credited).
export const withdrawnFor = async (ownerType, ownerId) => {
  const agg = await Withdrawal.aggregate([
    { $match: { ownerType, ownerId, status: { $in: ACTIVE_WITHDRAWAL_STATUSES } } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return agg[0]?.total || 0;
};

export const listWithdrawalsFor = async (ownerType, ownerId, { page = 1, limit = 20 } = {}) => {
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    Withdrawal.find({ ownerType, ownerId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Withdrawal.countDocuments({ ownerType, ownerId }),
  ]);
  return { items, total, page, limit };
};

/**
 * Create a withdrawal request with server-side amount validation and idempotency.
 * A repeated call with the same idempotencyKey returns the original request.
 */
export const createWithdrawalRequest = async ({ ownerType, ownerId, userId, amount, available, bankDetails, idempotencyKey }) => {
  const amt = Number(amount);
  if (!amt || Number.isNaN(amt) || amt < 1) throw ApiError.badRequest('Enter a valid amount');
  if (amt > available) throw ApiError.badRequest(`Amount exceeds your available balance (₹${available}).`);
  if (!bankDetails?.accountNumber) throw ApiError.badRequest('Add a bank account before requesting a withdrawal.');

  // Idempotent replay.
  if (idempotencyKey) {
    const existing = await Withdrawal.findOne({ ownerId, idempotencyKey }).lean();
    if (existing) return existing;
  }

  const bank = {
    accountNumberMasked: maskAccount(bankDetails.accountNumber),
    ifsc: bankDetails.ifscCode || null,
    accountHolderName: bankDetails.accountHolderName || null,
    bankName: bankDetails.bankName || null,
  };

  try {
    return await Withdrawal.create({
      ownerType, ownerId, userId, amount: amt, status: 'requested',
      idempotencyKey: idempotencyKey || null, bank,
    });
  } catch (e) {
    if (e.code === 11000 && idempotencyKey) {
      const existing = await Withdrawal.findOne({ ownerId, idempotencyKey }).lean();
      if (existing) return existing;
    }
    throw e;
  }
};

const ownerName = async (ownerType, ownerId) => {
  const Model = ownerType === 'lab' ? Lab : Doctor;
  const doc = await Model.findById(ownerId).select('name ownerName').lean();
  return doc?.ownerName || doc?.name || null;
};

// Admin transition. On 'credited', generates the invoice.
export const transitionWithdrawal = async (id, { status, failureReason }, adminId) => {
  const w = await Withdrawal.findById(id);
  if (!w) throw ApiError.notFound('Withdrawal not found');
  if (['credited', 'rejected'].includes(w.status)) {
    throw ApiError.badRequest(`A '${w.status}' withdrawal is final and cannot change.`);
  }
  const allowed = ['processing', 'credited', 'failed', 'rejected'];
  if (!allowed.includes(status)) throw ApiError.badRequest('Invalid status');

  w.status = status;
  w.processedBy = adminId || null;
  if (status === 'processing') w.processedAt = new Date();
  if (status === 'failed' || status === 'rejected') w.failureReason = failureReason || 'Not specified';
  if (status === 'credited') {
    w.creditedAt = new Date();
    try {
      w.invoiceUrl = await generateWithdrawalInvoice(w, await ownerName(w.ownerType, w.ownerId));
    } catch (e) {
      logger.warn(`Withdrawal invoice generation failed for ${w._id}: ${e.message}`);
    }
  }
  await w.save();
  return w;
};
