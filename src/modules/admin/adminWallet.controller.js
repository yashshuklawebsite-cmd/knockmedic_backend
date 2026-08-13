import Doctor from '../doctor/doctor.model.js';
import Lab from '../lab/lab.model.js';
import WalletLedger from '../doctor/walletLedger.model.js';
import Withdrawal from '../doctor/withdrawal.model.js';
import { transitionWithdrawal } from '../payout/payout.service.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { logAdminAction } from './auditLogger.js';

/**
 * GET /api/v1/admin/wallets
 * List all provider wallets (Doctors & Labs) with balance summaries and bank info.
 */
export const getAdminWallets = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, search, role } = req.query;

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;

  const docQuery = {};
  if (search) {
    const rx = new RegExp(search, 'i');
    docQuery.$or = [{ name: rx }, { email: rx }, { phone: rx }, { clinicName: rx }];
  }

  // Fetch Doctors & Labs
  const [doctors, labs] = await Promise.all([
    role === 'lab' ? [] : Doctor.find(docQuery).select('name email phone specialization clinicName bankDetails vault createdAt').lean(),
    role === 'doctor' ? [] : Lab.find(docQuery).select('name ownerName email phone bankDetails vault createdAt').lean(),
  ]);

  const combinedWallets = [
    ...doctors.map((d) => ({
      ownerId: d._id,
      ownerType: 'doctor',
      name: d.name,
      email: d.email,
      phone: d.phone,
      subTitle: d.specialization || d.clinicName || 'Doctor',
      bankDetails: d.bankDetails || null,
      availableBalance: d.vault?.availableBalance || 0,
      pendingBalance: d.vault?.pendingBalance || 0,
      currency: d.vault?.currency || 'INR',
      createdAt: d.createdAt,
    })),
    ...labs.map((l) => ({
      ownerId: l._id,
      ownerType: 'lab',
      name: l.name || l.ownerName,
      email: l.email,
      phone: l.phone,
      subTitle: 'Diagnostics Lab',
      bankDetails: l.bankDetails || null,
      availableBalance: l.vault?.availableBalance || 0,
      pendingBalance: l.vault?.pendingBalance || 0,
      currency: l.vault?.currency || 'INR',
      createdAt: l.createdAt,
    })),
  ];

  // Sort by available balance descending
  combinedWallets.sort((a, b) => b.availableBalance - a.availableBalance);

  const paginatedWallets = combinedWallets.slice(skip, skip + limitNum);
  const total = combinedWallets.length;

  return sendSuccess(res, {
    message: 'Admin wallets fetched successfully',
    data: {
      wallets: paginatedWallets,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * GET /api/v1/admin/wallets/:ownerId/transactions
 * List transaction ledger entries for a specific wallet or across all wallets.
 */
export const getAdminWalletTransactions = asyncHandler(async (req, res) => {
  const { ownerId } = req.params;
  const { page = 1, limit = 10, type, startDate, endDate } = req.query;

  const query = {};
  if (ownerId && ownerId !== 'all') {
    query.doctorId = ownerId;
  }

  if (type && type !== 'all') {
    query.type = type;
  }

  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) query.createdAt.$gte = new Date(startDate);
    if (endDate) query.createdAt.$lte = new Date(endDate);
  }

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;

  const [transactions, total] = await Promise.all([
    WalletLedger.find(query)
      .populate('doctorId', 'name email phone specialization')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    WalletLedger.countDocuments(query),
  ]);

  return sendSuccess(res, {
    message: 'Transaction history fetched successfully',
    data: {
      transactions,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * GET /api/v1/admin/payouts
 * List withdrawal payout requests with filtering and status counts.
 */
export const getAdminPayouts = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, status, ownerType } = req.query;

  const query = {};
  if (status && status !== 'all') {
    query.status = status;
  }
  if (ownerType) {
    query.ownerType = ownerType;
  }

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;

  const [withdrawals, total, pendingCount] = await Promise.all([
    Withdrawal.find(query)
      .populate('userId', 'name email phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Withdrawal.countDocuments(query),
    Withdrawal.countDocuments({ status: 'requested' }),
  ]);

  // Enrich withdrawals with owner doctor/lab names & total lifetime revenue
  const enrichedWithdrawals = await Promise.all(
    withdrawals.map(async (w) => {
      let ownerName = 'Provider';
      let totalLifetimeRevenue = 0;

      if (w.ownerType === 'doctor') {
        const doc = await Doctor.findById(w.ownerId).select('name specialization vault').lean();
        if (doc) {
          ownerName = doc.name;
          totalLifetimeRevenue = doc.vault?.availableBalance || 0;
        }
      } else if (w.ownerType === 'lab') {
        const lab = await Lab.findById(w.ownerId).select('name ownerName vault').lean();
        if (lab) {
          ownerName = lab.name || lab.ownerName;
          totalLifetimeRevenue = lab.vault?.availableBalance || 0;
        }
      }

      // Sum all credit entries in WalletLedger for provider total lifetime revenue
      const ledgerSum = await WalletLedger.aggregate([
        { $match: { doctorId: w.ownerId, type: { $in: ['appointment_fee', 'referral_credit', 'lab_fee'] } } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]);

      if (ledgerSum.length > 0 && ledgerSum[0].total > 0) {
        totalLifetimeRevenue = ledgerSum[0].total;
      }

      return {
        ...w,
        ownerName,
        totalLifetimeRevenue,
      };
    })
  );

  return sendSuccess(res, {
    message: 'Payout requests fetched successfully',
    data: {
      payouts: enrichedWithdrawals,
      pendingCount,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * GET /api/v1/admin/payouts/:id
 * Fetches full unmasked bank details and provider financial summary for payout processing.
 */
export const getAdminPayoutDetail = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const withdrawal = await Withdrawal.findById(id)
    .populate('userId', 'name email phone')
    .lean();

  if (!withdrawal) {
    throw ApiError.notFound('Payout request not found');
  }

  let fullBankDetails = {
    accountNumber: withdrawal.bank?.accountNumberMasked || 'Not provided',
    accountHolderName: withdrawal.bank?.accountHolderName || 'Not provided',
    ifscCode: withdrawal.bank?.ifsc || 'Not provided',
    bankName: withdrawal.bank?.bankName || 'Standard Bank',
    upiId: null,
  };

  let ownerName = 'Provider';
  let availableBalance = 0;
  let pendingBalance = 0;

  if (withdrawal.ownerType === 'doctor') {
    const doc = await Doctor.findById(withdrawal.ownerId).select('name email phone bankDetails vault').lean();
    if (doc) {
      ownerName = doc.name;
      availableBalance = doc.vault?.availableBalance || 0;
      pendingBalance = doc.vault?.pendingBalance || 0;
      if (doc.bankDetails) {
        fullBankDetails = {
          accountNumber: doc.bankDetails.accountNumber || withdrawal.bank?.accountNumberMasked || 'N/A',
          accountHolderName: doc.bankDetails.accountHolderName || withdrawal.bank?.accountHolderName || doc.name,
          ifscCode: doc.bankDetails.ifscCode || doc.bankDetails.ifsc || withdrawal.bank?.ifsc || 'N/A',
          bankName: doc.bankDetails.bankName || withdrawal.bank?.bankName || 'Bank',
          upiId: doc.bankDetails.upiId || null,
        };
      }
    }
  } else if (withdrawal.ownerType === 'lab') {
    const lab = await Lab.findById(withdrawal.ownerId).select('name ownerName email phone bankDetails vault').lean();
    if (lab) {
      ownerName = lab.name || lab.ownerName;
      availableBalance = lab.vault?.availableBalance || 0;
      pendingBalance = lab.vault?.pendingBalance || 0;
      if (lab.bankDetails) {
        fullBankDetails = {
          accountNumber: lab.bankDetails.accountNumber || withdrawal.bank?.accountNumberMasked || 'N/A',
          accountHolderName: lab.bankDetails.accountHolderName || withdrawal.bank?.accountHolderName || lab.name,
          ifscCode: lab.bankDetails.ifscCode || lab.bankDetails.ifsc || withdrawal.bank?.ifsc || 'N/A',
          bankName: lab.bankDetails.bankName || withdrawal.bank?.bankName || 'Bank',
          upiId: lab.bankDetails.upiId || null,
        };
      }
    }
  }

  // Lifetime revenue & payout totals
  const [ledgerSum, paidOutSum] = await Promise.all([
    WalletLedger.aggregate([
      { $match: { doctorId: withdrawal.ownerId, type: { $in: ['appointment_fee', 'referral_credit', 'lab_fee'] } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    Withdrawal.aggregate([
      { $match: { ownerId: withdrawal.ownerId, status: 'credited' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
  ]);

  const totalLifetimeRevenue = ledgerSum.length > 0 ? ledgerSum[0].total : availableBalance;
  const totalPaidOut = paidOutSum.length > 0 ? paidOutSum[0].total : 0;

  await logAdminAction({
    req,
    action: 'VIEW_PAYOUT_BANK_DETAILS',
    targetType: 'payout',
    targetId: id,
    details: { ownerId: withdrawal.ownerId },
  });

  return sendSuccess(res, {
    message: 'Payout detail and unmasked bank info retrieved',
    data: {
      payout: {
        ...withdrawal,
        ownerName,
        totalLifetimeRevenue,
        totalPaidOut,
        availableBalance,
        pendingBalance,
        fullBankDetails,
      },
    },
  });
});

/**
 * PATCH /api/v1/admin/payouts/:id/approve
 * Transition payout request status to 'credited'.
 */
export const adminApprovePayout = asyncHandler(async (req, res) => {
  const withdrawal = await transitionWithdrawal(req.params.id, { status: 'credited' }, req.user._id);

  await logAdminAction({
    req,
    action: 'APPROVE_PAYOUT',
    targetType: 'payout',
    targetId: req.params.id,
    details: { amount: withdrawal.amount, ownerId: withdrawal.ownerId },
  });

  return sendSuccess(res, {
    message: 'Payout marked as credited. (Note: External bank transfer executed manually).',
    data: {
      withdrawal,
      paymentNotice: 'Actual money movement is executed manually/externally.',
    },
  });
});

/**
 * PATCH /api/v1/admin/payouts/:id/reject
 * Transition payout request status to 'rejected' with reason.
 */
export const adminRejectPayout = asyncHandler(async (req, res) => {
  const { reason = 'Rejected by administrator' } = req.body;

  const withdrawal = await transitionWithdrawal(
    req.params.id,
    { status: 'rejected', failureReason: reason },
    req.user._id
  );

  await logAdminAction({
    req,
    action: 'REJECT_PAYOUT',
    targetType: 'payout',
    targetId: req.params.id,
    details: { reason, amount: withdrawal.amount, ownerId: withdrawal.ownerId },
  });

  return sendSuccess(res, {
    message: 'Payout request rejected successfully',
    data: { withdrawal },
  });
});
