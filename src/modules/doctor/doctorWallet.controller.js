import Doctor from './doctor.model.js';
import Appointment from '../appointment/appointment.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { withdrawnFor, listWithdrawalsFor, createWithdrawalRequest } from '../payout/payout.service.js';
import Withdrawal from './withdrawal.model.js';
import WalletLedger from './walletLedger.model.js';
import { referralCreditsFor } from '../referral/referral.service.js';

const OWNER = 'doctor';
const maskAccount = (acc) => (acc && acc.length > 4 ? `••••${acc.slice(-4)}` : (acc || null));

const myDoctor = async (userId) => {
  const doctor = await Doctor.findOne({ userId }).select('_id name bankDetails').lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  return doctor;
};

const computeBalances = async (doctorId) => {
  const [agg, withdrawn, referral] = await Promise.all([
    Appointment.aggregate([
      { $match: { doctorId, paymentStatus: 'paid' } },
      { $group: {
          _id: null,
          total:     { $sum: '$fee' },
          available: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, '$fee', 0] } },
          pending:   { $sum: { $cond: [{ $in: ['$status', ['booked', 'confirmed']] }, '$fee', 0] } },
      } },
    ]),
    withdrawnFor(OWNER, doctorId),
    referralCreditsFor(doctorId),
  ]);
  const a = agg[0] || { total: 0, available: 0, pending: 0 };
  // Settled referral credits are withdrawable earnings; pending ones aren't yet.
  const consultAvailable = a.available + referral.settled;
  return {
    totalEarnings: a.total + referral.settled,
    referralCredits: referral.settled,
    pending: a.pending + referral.pending,
    withdrawn,
    available: Math.max(0, consultAvailable - withdrawn),
  };
};

const bankView = (bankDetails) => ({
  hasBank: !!bankDetails?.accountNumber,
  accountNumberMasked: maskAccount(bankDetails?.accountNumber),
  ifsc: bankDetails?.ifscCode || null,
  accountHolderName: bankDetails?.accountHolderName || null,
  bankName: bankDetails?.bankName || null,
});

// GET /doctors/vault  (alias: /doctors/wallet)
export const getDoctorWallet = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const bal = await computeBalances(doctor._id);
  return sendSuccess(res, {
    data: { currency: 'INR', ...bal, bank: bankView(doctor.bankDetails) },
  });
});

// GET /doctors/vault/ledger?page=  — unified earnings + withdrawals, most recent first.
export const getVaultLedger = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));

  const [earnings, withdrawals, referralCredits] = await Promise.all([
    Appointment.find({ doctorId: doctor._id, paymentStatus: 'paid' })
      .sort({ scheduledAt: -1 }).limit(200)
      .select('patient fee scheduledAt consultationMode status').lean(),
    Withdrawal.find({ ownerType: OWNER, ownerId: doctor._id }).sort({ createdAt: -1 }).limit(200).lean(),
    WalletLedger.find({ doctorId: doctor._id, type: 'referral_credit' })
      .sort({ createdAt: -1 }).limit(200).lean(),
  ]);

  const events = [
    ...earnings.map((e) => ({
      id: `e_${e._id}`, type: 'credit', amount: e.fee || 0,
      description: `Consultation — ${e.patient?.name || 'Patient'}`,
      status: e.status === 'completed' ? 'settled' : 'processing',
      date: e.scheduledAt,
    })),
    ...referralCredits.map((c) => ({
      id: `r_${c._id}`, type: 'credit', amount: c.amount,
      description: c.note || 'Referral credit',
      status: c.status === 'reversed' ? 'reversed' : (c.status === 'settled' ? 'settled' : 'processing'),
      date: c.createdAt,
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

// GET /doctors/vault/withdrawals?page=
export const getVaultWithdrawals = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const page = Math.max(1, Number(req.query.page) || 1);
  const { items, total } = await listWithdrawalsFor(OWNER, doctor._id, { page, limit: 20 });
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

// PUT /doctors/vault/bank
export const updateVaultBank = asyncHandler(async (req, res) => {
  const { accountNumber, ifscCode, accountHolderName, bankName } = req.body;
  const doctor = await Doctor.findOne({ userId: req.user._id });
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  doctor.bankDetails = {
    accountNumber, ifscCode: (ifscCode || '').toUpperCase(),
    accountHolderName, bankName: bankName || doctor.bankDetails?.bankName || null,
  };
  await doctor.save();
  return sendSuccess(res, { message: 'Bank account saved', data: { bank: bankView(doctor.bankDetails) } });
});

// POST /doctors/vault/withdraw  { amount, idempotencyKey }
export const requestWithdrawal = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id }).select('_id bankDetails').lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  const bal = await computeBalances(doctor._id);

  const withdrawal = await createWithdrawalRequest({
    ownerType: OWNER, ownerId: doctor._id, userId: req.user._id,
    amount: req.body.amount, available: bal.available,
    bankDetails: doctor.bankDetails, idempotencyKey: req.body.idempotencyKey,
  });

  return sendSuccess(res, {
    statusCode: 201, message: 'Withdrawal requested',
    data: { withdrawal: { id: withdrawal._id, amount: withdrawal.amount, status: withdrawal.status } },
  });
});
