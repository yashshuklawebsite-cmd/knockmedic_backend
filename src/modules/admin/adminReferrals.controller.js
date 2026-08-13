import Referral from '../referral/referral.model.js';
import Doctor from '../doctor/doctor.model.js';
import WalletLedger from '../doctor/walletLedger.model.js';
import { reverseCredit } from '../referral/referral.service.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import config from '../../config/index.js';

/**
 * GET /api/v1/admin/referrals
 * List all doctor referrals with filters, pagination, search, and suspicious volume flags.
 */
export const getAdminReferrals = asyncHandler(async (req, res) => {
  const {
    page = 1,
    limit = 10,
    status,
    fromDoctorId,
    search,
    startDate,
    endDate,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  } = req.query;

  const query = {};

  if (status && status !== 'all') {
    if (status === 'disputed') {
      query.flagged = true;
    } else {
      query.status = status;
    }
  }

  if (fromDoctorId) {
    query.fromDoctorId = fromDoctorId;
  }

  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) query.createdAt.$gte = new Date(startDate);
    if (endDate) query.createdAt.$lte = new Date(endDate);
  }

  if (search) {
    const rx = new RegExp(search, 'i');
    query.$or = [
      { fromDoctorName: rx },
      { targetName: rx },
      { 'patient.name': rx },
    ];
  }

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;
  const sortDirection = sortOrder === 'asc' ? 1 : -1;

  const [referrals, total, pendingCount] = await Promise.all([
    Referral.find(query)
      .populate('fromDoctorId', 'name specialization phone clinicName')
      .populate('userId', 'name email phone')
      .populate('walletCreditId')
      .sort({ [sortBy]: sortDirection })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Referral.countDocuments(query),
    Referral.countDocuments({ status: 'pending' }),
  ]);

  // Calculate 7-day referral counts per referring doctor to flag high volume
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const doctorIds = Array.from(new Set(referrals.map((r) => String(r.fromDoctorId?._id || r.fromDoctorId)).filter(Boolean)));

  const recentCounts = await Referral.aggregate([
    {
      $match: {
        fromDoctorId: { $in: doctorIds.map((id) => new (Referral.base.Types.ObjectId)(id)) },
        createdAt: { $gte: sevenDaysAgo },
      },
    },
    { $group: { _id: '$fromDoctorId', count: { $sum: 1 } } },
  ]);

  const countMap = new Map(recentCounts.map((item) => [String(item._id), item.count]));

  // Attach recent 7-day count to each referral row
  const enrichedReferrals = referrals.map((ref) => {
    const docId = String(ref.fromDoctorId?._id || ref.fromDoctorId);
    const recent7DayCount = countMap.get(docId) || 1;
    return {
      ...ref,
      recent7DayCount,
      isHighVolume: recent7DayCount >= 5 || ref.flagged,
    };
  });

  return sendSuccess(res, {
    message: 'Admin referrals fetched successfully',
    data: {
      referrals: enrichedReferrals,
      pendingCount,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * PATCH /api/v1/admin/referrals/:id/credit
 * Admin manually approves and settles wallet credit for a referral.
 */
export const adminApproveReferralCredit = asyncHandler(async (req, res) => {
  const referral = await Referral.findById(req.params.id);
  if (!referral) {
    throw ApiError.notFound('Referral record not found');
  }

  if (referral.walletCreditId) {
    const existingLedger = await WalletLedger.findById(referral.walletCreditId);
    if (existingLedger && existingLedger.status === 'settled') {
      return sendSuccess(res, {
        message: 'Wallet credit was already approved and settled',
        data: { referral, ledger: existingLedger },
      });
    }
  }

  const creditAmount = config.referral?.creditAmount || 100;

  // Create or update wallet credit ledger
  const ledger = await WalletLedger.create({
    doctorId: referral.fromDoctorId,
    amount: creditAmount,
    type: 'referral_credit',
    referenceId: referral._id,
    referenceModel: 'Referral',
    status: 'settled',
    settledAt: new Date(),
    note: `Admin approved referral credit — ${referral.patient?.name || 'Patient'}`,
  });

  referral.status = 'visit_completed';
  referral.visitCompletedAt = referral.visitCompletedAt || new Date();
  referral.walletCreditId = ledger._id;
  await referral.save();

  return sendSuccess(res, {
    message: `Referral credit of ₹${creditAmount} approved and credited successfully`,
    data: { referral, ledger },
  });
});

/**
 * PATCH /api/v1/admin/referrals/:id/dispute
 * Admin marks a referral as disputed and reverses any associated wallet credit.
 */
export const adminDisputeReferral = asyncHandler(async (req, res) => {
  const { reason = 'Disputed by administrator' } = req.body;

  const result = await reverseCredit(req.params.id, req.user._id, reason);

  return sendSuccess(res, {
    message: 'Referral marked as disputed and credit reversed',
    data: result,
  });
});
