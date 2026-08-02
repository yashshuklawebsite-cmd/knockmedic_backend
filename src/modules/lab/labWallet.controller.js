import Lab from './lab.model.js';
import LabBooking from './labBooking.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { withdrawnFor, listWithdrawalsFor, createWithdrawalRequest } from '../payout/payout.service.js';
import Withdrawal from '../doctor/withdrawal.model.js';

const OWNER = 'lab';
const ACTIVE = ['pending', 'confirmed', 'sample-collected', 'processing', 'report-ready'];
const maskAccount = (acc) => (acc && acc.length > 4 ? `••••${acc.slice(-4)}` : (acc || null));

const myLab = async (userId) => {
  const lab = await Lab.findOne({ userId }).select('_id name bankDetails').lean();
  if (!lab) throw ApiError.notFound('Lab profile not found');
  return lab;
};

const computeBalances = async (labId) => {
  const [agg, withdrawn] = await Promise.all([
    LabBooking.aggregate([
      { $match: { labId, paymentStatus: 'paid' } },
      { $group: {
          _id: null,
          total:     { $sum: '$totalAmount' },
          available: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, '$totalAmount', 0] } },
          pending:   { $sum: { $cond: [{ $in: ['$status', ACTIVE] }, '$totalAmount', 0] } },
      } },
    ]),
    withdrawnFor(OWNER, labId),
  ]);
  const a = agg[0] || { total: 0, available: 0, pending: 0 };
  return { totalEarnings: a.total, pending: a.pending, withdrawn, available: Math.max(0, a.available - withdrawn) };
};

const bankView = (b) => ({
  hasBank: !!b?.accountNumber,
  accountNumberMasked: maskAccount(b?.accountNumber),
  ifsc: b?.ifscCode || null,
  accountHolderName: b?.accountHolderName || null,
  bankName: b?.bankName || null,
});

export const getLabWallet = asyncHandler(async (req, res) => {
  const lab = await myLab(req.user._id);
  const bal = await computeBalances(lab._id);
  return sendSuccess(res, { data: { currency: 'INR', ...bal, bank: bankView(lab.bankDetails) } });
});

export const getWalletLedger = asyncHandler(async (req, res) => {
  const lab = await myLab(req.user._id);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));

  const [earnings, withdrawals] = await Promise.all([
    LabBooking.find({ labId: lab._id, paymentStatus: 'paid' })
      .sort({ scheduledDate: -1 }).limit(200)
      .select('patient totalAmount scheduledDate status').lean(),
    Withdrawal.find({ ownerType: OWNER, ownerId: lab._id }).sort({ createdAt: -1 }).limit(200).lean(),
  ]);

  const events = [
    ...earnings.map((e) => ({
      id: `e_${e._id}`, type: 'credit', amount: e.totalAmount || 0,
      description: `Booking — ${e.patient?.name || 'Patient'}`,
      status: e.status === 'completed' ? 'settled' : 'processing', date: e.scheduledDate,
    })),
    ...withdrawals.map((w) => ({
      id: `w_${w._id}`, type: 'debit', amount: w.amount,
      description: 'Withdrawal to bank', status: w.status, date: w.createdAt,
    })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));

  const total = events.length;
  const paged = events.slice((page - 1) * limit, page * limit);
  return sendSuccess(res, { data: { ledger: paged, pagination: buildPaginationMeta(total, page, limit) } });
});

export const getWalletWithdrawals = asyncHandler(async (req, res) => {
  const lab = await myLab(req.user._id);
  const page = Math.max(1, Number(req.query.page) || 1);
  const { items, total } = await listWithdrawalsFor(OWNER, lab._id, { page, limit: 20 });
  return sendSuccess(res, {
    data: {
      withdrawals: items.map((w) => ({
        id: w._id, amount: w.amount, status: w.status, failureReason: w.failureReason,
        invoiceUrl: w.invoiceUrl, bank: w.bank, createdAt: w.createdAt, creditedAt: w.creditedAt,
      })),
      pagination: buildPaginationMeta(total, page, 20),
    },
  });
});

export const updateWalletBank = asyncHandler(async (req, res) => {
  const { accountNumber, ifscCode, accountHolderName, bankName } = req.body;
  const lab = await Lab.findOne({ userId: req.user._id });
  if (!lab) throw ApiError.notFound('Lab profile not found');
  lab.bankDetails = {
    accountNumber, ifscCode: (ifscCode || '').toUpperCase(),
    accountHolderName, bankName: bankName || lab.bankDetails?.bankName || null,
  };
  await lab.save();
  return sendSuccess(res, { message: 'Bank account saved', data: { bank: bankView(lab.bankDetails) } });
});

export const requestWithdrawal = asyncHandler(async (req, res) => {
  const lab = await Lab.findOne({ userId: req.user._id }).select('_id bankDetails').lean();
  if (!lab) throw ApiError.notFound('Lab profile not found');
  const bal = await computeBalances(lab._id);

  const withdrawal = await createWithdrawalRequest({
    ownerType: OWNER, ownerId: lab._id, userId: req.user._id,
    amount: req.body.amount, available: bal.available,
    bankDetails: lab.bankDetails, idempotencyKey: req.body.idempotencyKey,
  });

  return sendSuccess(res, {
    statusCode: 201, message: 'Withdrawal requested',
    data: { withdrawal: { id: withdrawal._id, amount: withdrawal.amount, status: withdrawal.status } },
  });
});
