import mongoose from 'mongoose';
import config from '../../config/index.js';
import { ApiError, ApiResponse } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import {
  SalesProfile,
  SalesLead,
  SalesCommission,
  SalesPayout,
  SalesCommissionSlab,
} from './sales.model.js';
import {
  salesLogin as salesServiceLogin,
  createLead as salesServiceCreateLead,
  getPartnerLeads,
  getLeadDetail as salesServiceGetLeadDetail,
  updateLeadStatus as salesServiceUpdateLeadStatus,
  getPartnerEarnings,
  getDashboardStats,
  createSalesUser as salesServiceCreateSalesUser,
  approveCommission as salesServiceApproveCommission,
  createPayout as salesServiceCreatePayout,
  updatePayoutStatus,
  inviteSalesMember as salesServiceInviteSalesMember,
  salesGoogleLogin as salesServiceGoogleLogin,
} from './sales.service.js';

/**
 * 1. salesLogin
 * Call salesLogin service. Set HttpOnly cookies for accessToken and refreshToken
 * using same cookie config as the existing auth controller.
 * Return ApiResponse 200 with { user, profile, accessToken }.
 */
export const salesLogin = asyncHandler(async (req, res) => {
  const { loginId, password } = req.body;
  const result = await salesServiceLogin(loginId, password);

  const isProduction = config.env === 'production';
  const cookieBase = {
    httpOnly: true,
    secure:   isProduction,
    sameSite: isProduction ? 'strict' : 'lax',
    path:     '/',
  };

  res.cookie('accessToken', result.accessToken, {
    ...cookieBase,
    maxAge: 15 * 60 * 1000, // 15 mins
  });

  res.cookie('refreshToken', result.refreshToken, {
    ...cookieBase,
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  });

  return new ApiResponse(
    200,
    {
      user:        result.user,
      profile:     result.profile,
      accessToken: result.accessToken,
    },
    'Login successful'
  ).send(res);
});

/**
 * 2. getSalesMe
 * Find SalesProfile where userId===req.user._id.
 * Return ApiResponse 200 { user: req.user, profile }.
 */
export const getSalesMe = asyncHandler(async (req, res) => {
  const profile = await SalesProfile.findOne({ userId: req.user._id });
  if (!profile) {
    throw ApiError.notFound('Sales profile not found for this account');
  }

  return new ApiResponse(
    200,
    {
      user: req.user,
      profile,
    },
    'Profile retrieved successfully'
  ).send(res);
});

/**
 * 3. createLead
 * Find SalesProfile for req.user._id. Call createLead service.
 * If result.isDuplicate return ApiResponse 200 result 'Possible duplicate flagged for review'.
 * Else ApiResponse 201 result 'Lead submitted'.
 */
export const createLead = asyncHandler(async (req, res) => {
  const profile = await SalesProfile.findOne({ userId: req.user._id });
  if (!profile) {
    throw ApiError.forbidden('Sales profile not found');
  }

  const result = await salesServiceCreateLead(profile._id, {
    ...req.body,
    userId: req.user._id,
  });

  if (result.isDuplicate) {
    return new ApiResponse(200, result, 'Possible duplicate flagged for review').send(res);
  }

  return new ApiResponse(201, result, 'Lead submitted').send(res);
});

/**
 * 4. getMyLeads
 * Find SalesProfile for req.user._id. Call getPartnerLeads. Return ApiResponse 200.
 */
export const getMyLeads = asyncHandler(async (req, res) => {
  const profile = await SalesProfile.findOne({ userId: req.user._id });
  if (!profile) {
    throw ApiError.forbidden('Sales profile not found');
  }

  const result = await getPartnerLeads(profile._id, req.query);
  return new ApiResponse(200, result, 'Partner leads retrieved').send(res);
});

/**
 * 5. getAllLeads
 * Build filter from req.query (status, serviceCategory, partnerId, coordinatorId, search, page, limit).
 * Query SalesLead with mongoose, populate partnerId selecting fullName and employeeCode from SalesProfile.
 * Sort createdAt desc. Paginate. Return ApiResponse 200.
 */
export const getAllLeads = asyncHandler(async (req, res) => {
  const { status, serviceCategory, partnerId, coordinatorId, search } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const query = {};
  if (status) query.status = status;
  if (serviceCategory) query.serviceCategory = serviceCategory;
  if (partnerId) query.partnerId = partnerId;
  if (coordinatorId) query.coordinatorId = coordinatorId;
  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { patientName: searchRegex },
      { leadId: searchRegex },
    ];
  }

  const [leads, total] = await Promise.all([
    SalesLead.find(query)
      .populate('partnerId', 'fullName employeeCode')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SalesLead.countDocuments(query),
  ]);

  const totalPages = Math.ceil(total / limit) || 1;

  return new ApiResponse(
    200,
    { leads, total, page, totalPages },
    'Leads retrieved successfully'
  ).send(res);
});

/**
 * 6. getLeadDetail
 * Call getLeadDetail service with req.params.leadId, req.user._id, req.user.role. Return ApiResponse 200.
 */
export const getLeadDetail = asyncHandler(async (req, res) => {
  const result = await salesServiceGetLeadDetail(
    req.params.leadId,
    req.user._id,
    req.user.role
  );
  return new ApiResponse(200, result, 'Lead detail retrieved').send(res);
});

/**
 * 7. updateLeadStatus
 * Call updateLeadStatus service with req.params.leadId, req.body.status, req.user._id, req.body.note, req.body.
 * Return ApiResponse 200.
 */
export const updateLeadStatus = asyncHandler(async (req, res) => {
  const result = await salesServiceUpdateLeadStatus(
    req.params.leadId,
    req.body.status,
    req.user._id,
    req.body.note,
    req.body
  );
  return new ApiResponse(200, result, 'Lead status updated successfully').send(res);
});

/**
 * 8. getMyEarnings
 * Find SalesProfile for req.user._id. Call getPartnerEarnings. Return ApiResponse 200.
 */
export const getMyEarnings = asyncHandler(async (req, res) => {
  const profile = await SalesProfile.findOne({ userId: req.user._id });
  if (!profile) {
    throw ApiError.forbidden('Sales profile not found');
  }

  const result = await getPartnerEarnings(profile._id, req.query);
  return new ApiResponse(200, result, 'Earnings retrieved successfully').send(res);
});

/**
 * 9. getDashboard
 * Find SalesProfile for req.user._id. Call getDashboardStats. Return ApiResponse 200.
 */
export const getDashboard = asyncHandler(async (req, res) => {
  const profile = await SalesProfile.findOne({ userId: req.user._id });
  if (!profile) {
    if (req.user.role === 'admin' || req.user.role === 'sales_super_admin') {
      const result = await getDashboardStats(null, 'sales_super_admin');
      return new ApiResponse(200, result, 'Dashboard statistics retrieved').send(res);
    }
    throw ApiError.forbidden('Sales profile not found');
  }

  const result = await getDashboardStats(profile._id, req.user.role);
  return new ApiResponse(200, result, 'Dashboard statistics retrieved').send(res);
});

/**
 * 10. getAllCommissions
 * Query SalesCommission with optional filters from req.query (partnerId, status).
 * Populate leadId (leadId, serviceCategory, patientName), partnerId (fullName, employeeCode).
 * Return ApiResponse 200.
 */
export const getAllCommissions = asyncHandler(async (req, res) => {
  const { partnerId, status } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const query = {};
  if (partnerId) query.partnerId = partnerId;
  if (status) query.status = status;

  const [commissions, total] = await Promise.all([
    SalesCommission.find(query)
      .populate('leadId', 'leadId serviceCategory patientName')
      .populate('partnerId', 'fullName employeeCode')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SalesCommission.countDocuments(query),
  ]);

  const totalPages = Math.ceil(total / limit) || 1;

  return new ApiResponse(
    200,
    { commissions, total, page, totalPages },
    'Commissions retrieved successfully'
  ).send(res);
});

/**
 * 11. approveCommission
 * Call approveCommission service. Return ApiResponse 200.
 */
export const approveCommission = asyncHandler(async (req, res) => {
  const commissionId = req.params.commissionId || req.body.commissionId;
  let { action, status, finalAmount, note } = req.body;

  if (!action && status) {
    action = status === 'approved' ? 'approve' : 'reject';
  }

  const result = await salesServiceApproveCommission(
    commissionId,
    req.user._id,
    action || 'approve',
    finalAmount,
    note
  );

  return new ApiResponse(200, result, `Commission ${action || 'updated'} successfully`).send(res);
});

/**
 * 12. getAllPayouts
 * Query SalesPayout with optional filters (partnerId, status, period).
 * Populate partnerId (fullName, employeeCode). Return ApiResponse 200.
 */
export const getAllPayouts = asyncHandler(async (req, res) => {
  const { partnerId, status, period } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const query = {};
  if (partnerId) query.partnerId = partnerId;
  if (status) query.status = status;
  if (period) query.period = period;

  const [payouts, total] = await Promise.all([
    SalesPayout.find(query)
      .populate('partnerId', 'fullName employeeCode')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SalesPayout.countDocuments(query),
  ]);

  const totalPages = Math.ceil(total / limit) || 1;

  return new ApiResponse(
    200,
    { payouts, total, page, totalPages },
    'Payouts retrieved successfully'
  ).send(res);
});

/**
 * 13. createPayout
 * Call createPayout service. Return ApiResponse 201.
 */
export const createPayout = asyncHandler(async (req, res) => {
  const result = await salesServiceCreatePayout(req.user._id, req.body);
  return new ApiResponse(201, result, 'Payout batch created successfully').send(res);
});

/**
 * 14. updatePayout
 * Call updatePayoutStatus service with req.params.payoutId, req.user._id, req.body. Return ApiResponse 200.
 */
export const updatePayout = asyncHandler(async (req, res) => {
  const result = await updatePayoutStatus(req.params.payoutId, req.user._id, req.body);
  return new ApiResponse(200, result, 'Payout status updated successfully').send(res);
});

/**
 * 15. getAllSalesProfiles
 * Query SalesProfile with optional filters (role, territory, status from req.query).
 * Populate userId selecting name, email, phone. Return ApiResponse 200.
 */
export const getAllSalesProfiles = asyncHandler(async (req, res) => {
  const { role, territory, status } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 50));
  const skip = (page - 1) * limit;

  const query = {};
  if (role) query.role = role;
  if (territory) query.territory = territory;
  if (status) query.status = status;

  const [profiles, total] = await Promise.all([
    SalesProfile.find(query)
      .populate('userId', 'name email phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SalesProfile.countDocuments(query),
  ]);

  const totalPages = Math.ceil(total / limit) || 1;

  return new ApiResponse(
    200,
    { profiles, total, page, totalPages },
    'Sales profiles retrieved successfully'
  ).send(res);
});

/**
 * 16. createSalesUser
 * Call createSalesUser service. Return ApiResponse 201.
 */
export const createSalesUser = asyncHandler(async (req, res) => {
  const result = await salesServiceCreateSalesUser(req.user._id, req.body);
  return new ApiResponse(201, result, 'Sales user created successfully').send(res);
});

/**
 * 17. getAllSlabs
 * Retrieve all commission slabs.
 */
export const getAllSlabs = asyncHandler(async (req, res) => {
  const slabs = await SalesCommissionSlab.find().sort({ createdAt: -1 }).lean();
  return new ApiResponse(200, { slabs }, 'Commission slabs retrieved').send(res);
});

/**
 * 18. createSlab
 * Create a new commission slab.
 */
export const createSlab = asyncHandler(async (req, res) => {
  const { slabName, serviceCategory, rewardType, amount, effectiveFrom, effectiveTo } = req.body;
  const slab = await SalesCommissionSlab.create({
    slabName,
    serviceCategory,
    rewardType: rewardType || 'fixed',
    amount,
    effectiveFrom: effectiveFrom || new Date(),
    effectiveTo: effectiveTo || null,
    approvedBy: req.user._id,
  });
  return new ApiResponse(201, slab, 'Commission slab created').send(res);
});

/**
 * 19. getAuditLogs
 * Retrieve recent audit trail entries across leads and payouts.
 */
export const getAuditLogs = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 50));

  const leads = await SalesLead.find(
    { 'auditTrail.0': { $exists: true } },
    { leadId: 1, patientName: 1, auditTrail: 1 }
  )
    .sort({ updatedAt: -1 })
    .limit(limit * 2)
    .lean();

  const logs = [];
  leads.forEach((l) => {
    (l.auditTrail || []).forEach((entry) => {
      logs.push({
        _id: entry._id || `${l._id}_${entry.timestamp}`,
        leadId: l.leadId,
        patientName: l.patientName,
        action: entry.action,
        performedByName: entry.performedByName,
        previousStatus: entry.previousStatus,
        newStatus: entry.newStatus,
        timestamp: entry.timestamp,
        note: entry.note,
      });
    });
  });

  logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const paginatedLogs = logs.slice((page - 1) * limit, page * limit);
  const total = logs.length;
  const totalPages = Math.ceil(total / limit) || 1;

  return new ApiResponse(
    200,
    { logs: paginatedLogs, total, page, totalPages },
    'Audit logs retrieved'
  ).send(res);
});

/**
 * 20. getPartnerStats
 * Accepts optional query: role='sales_partner', territory, status, search, page=1, limit=20
 * Aggregate query on SalesProfile with $lookup and $addFields.
 * Return paginated { partners: [...profileWithStats], total, page, totalPages }
 */
export const getPartnerStats = asyncHandler(async (req, res) => {
  const { role = 'sales_partner', territory, status, search } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const match = {};
  if (role && role !== 'all') {
    match.role = role;
  }
  if (territory && territory !== 'all') {
    match.territory = territory;
  }
  if (status && status !== 'all') {
    match.status = status;
  }
  if (search && String(search).trim()) {
    const q = String(search).trim();
    match.$or = [
      { fullName: { $regex: q, $options: 'i' } },
      { employeeCode: { $regex: q, $options: 'i' } },
    ];
  }

  const aggregation = await SalesProfile.aggregate([
    { $match: match },
    { $sort: { createdAt: -1 } },
    {
      $facet: {
        metadata: [{ $count: 'total' }],
        data: [
          { $skip: skip },
          { $limit: limit },
          {
            $lookup: {
              from: 'users',
              localField: 'userId',
              foreignField: '_id',
              as: 'userInfo',
            },
          },
          {
            $lookup: {
              from: 'salesleads',
              localField: '_id',
              foreignField: 'partnerId',
              as: 'leads',
            },
          },
          {
            $lookup: {
              from: 'salescommissions',
              localField: '_id',
              foreignField: 'partnerId',
              as: 'commissions',
            },
          },
          {
            $addFields: {
              user: { $arrayElemAt: ['$userInfo', 0] },
              totalLeads: { $size: '$leads' },
              activeLeads: {
                $size: {
                  $filter: {
                    input: '$leads',
                    as: 'lead',
                    cond: {
                      $not: {
                        $in: ['$$lead.status', ['rejected', 'paid']],
                      },
                    },
                  },
                },
              },
              completedLeads: {
                $size: {
                  $filter: {
                    input: '$leads',
                    as: 'lead',
                    cond: {
                      $in: ['$$lead.status', ['service_completed', 'approved', 'paid']],
                    },
                  },
                },
              },
              totalEarned: {
                $reduce: {
                  input: {
                    $filter: {
                      input: '$commissions',
                      as: 'comm',
                      cond: { $eq: ['$$comm.status', 'paid'] },
                    },
                  },
                  initialValue: 0,
                  in: { $add: ['$$value', { $ifNull: ['$$this.finalAmount', 0] }] },
                },
              },
              pendingEarnings: {
                $reduce: {
                  input: {
                    $filter: {
                      input: '$commissions',
                      as: 'comm',
                      cond: {
                        $in: ['$$comm.status', ['pending', 'under_review', 'approved']],
                      },
                    },
                  },
                  initialValue: 0,
                  in: { $add: ['$$value', { $ifNull: ['$$this.finalAmount', 0] }] },
                },
              },
              lastLeadAt: { $max: '$leads.createdAt' },
            },
          },
          {
            $addFields: {
              conversionRate: {
                $cond: [
                  { $gt: ['$totalLeads', 0] },
                  {
                    $round: [
                      {
                        $multiply: [
                          { $divide: ['$completedLeads', '$totalLeads'] },
                          100,
                        ],
                      },
                      1,
                    ],
                  },
                  0,
                ],
              },
            },
          },
          {
            $project: {
              leads: 0,
              commissions: 0,
              userInfo: 0,
              'user.password': 0,
            },
          },
        ],
      },
    },
  ]);

  const total = aggregation[0]?.metadata[0]?.total || 0;
  const partners = aggregation[0]?.data || [];
  const totalPages = Math.ceil(total / limit) || 1;

  return new ApiResponse(
    200,
    { partners, total, page, totalPages },
    'Partner statistics retrieved successfully'
  ).send(res);
});

/**
 * 21. getSinglePartnerDetail
 * Params: :profileId
 * Fetch SalesProfile by _id, populate userId (name, email, phone)
 * Fetch last 20 SalesLeads by partnerId, sorted createdAt desc
 * Fetch all SalesCommissions by partnerId
 * Calculate same stats for this single partner
 * Return { profile, stats, recentLeads, commissions }
 */
export const getSinglePartnerDetail = asyncHandler(async (req, res) => {
  const { profileId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(profileId)) {
    throw ApiError.badRequest('Invalid partner profile ID format');
  }

  const profile = await SalesProfile.findById(profileId).populate(
    'userId',
    'name email phone'
  );

  if (!profile) {
    throw ApiError.notFound('Sales profile not found');
  }

  const [recentLeads, allCommissions, leadCounts] = await Promise.all([
    SalesLead.find({ partnerId: profile._id })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    SalesCommission.find({ partnerId: profile._id })
      .sort({ createdAt: -1 })
      .populate('leadId', 'leadId patientName serviceCategory status')
      .lean(),
    SalesLead.aggregate([
      { $match: { partnerId: profile._id } },
      {
        $group: {
          _id: null,
          totalLeads: { $sum: 1 },
          activeLeads: {
            $sum: {
              $cond: [
                { $not: [{ $in: ['$status', ['rejected', 'paid']] }] },
                1,
                0,
              ],
            },
          },
          completedLeads: {
            $sum: {
              $cond: [
                { $in: ['$status', ['service_completed', 'approved', 'paid']] },
                1,
                0,
              ],
            },
          },
          lastLeadAt: { $max: '$createdAt' },
        },
      },
    ]),
  ]);

  const totalLeads = leadCounts[0]?.totalLeads || 0;
  const activeLeads = leadCounts[0]?.activeLeads || 0;
  const completedLeads = leadCounts[0]?.completedLeads || 0;
  const lastLeadAt = leadCounts[0]?.lastLeadAt || null;

  let totalEarned = 0;
  let pendingEarnings = 0;

  allCommissions.forEach((c) => {
    const amount = Number(c.finalAmount ?? c.calculatedAmount ?? 0);
    if (c.status === 'paid') {
      totalEarned += amount;
    } else if (['pending', 'under_review', 'approved'].includes(c.status)) {
      pendingEarnings += amount;
    }
  });

  const conversionRate =
    totalLeads > 0 ? Number(((completedLeads / totalLeads) * 100).toFixed(1)) : 0;

  const stats = {
    totalLeads,
    activeLeads,
    completedLeads,
    totalEarned,
    pendingEarnings,
    lastLeadAt,
    conversionRate,
  };

  return new ApiResponse(
    200,
    {
      profile,
      stats,
      recentLeads,
      commissions: allCommissions,
    },
    'Partner details retrieved successfully'
  ).send(res);
});

/**
 * 22. inviteSalesMember
 * Call salesService.inviteSalesMember(req.user._id, req.body)
 * Return ApiResponse 201 result 'Team member invited successfully'
 */
export const inviteSalesMember = asyncHandler(async (req, res) => {
  const result = await salesServiceInviteSalesMember(req.user._id, req.body);
  return new ApiResponse(201, result, 'Team member invited successfully').send(res);
});

/**
 * 23. salesGoogleLogin
 * Get idToken from req.body.idToken
 * If not provided → throw ApiError 400 'Firebase ID token required'
 * Call salesService.salesGoogleLogin(idToken)
 * Set HttpOnly cookies for accessToken and refreshToken (same as existing auth controller cookie config)
 * Return ApiResponse 200 { user, profile, accessToken } 'Login successful'
 */
export const salesGoogleLogin = asyncHandler(async (req, res) => {
  const idToken = req.body?.idToken || req.body?.firebaseIdToken;
  if (!idToken) {
    throw ApiError.badRequest('Firebase ID token required');
  }

  const result = await salesServiceGoogleLogin(idToken);

  const isProduction = config.env === 'production';
  const cookieBase = {
    httpOnly: true,
    secure:   isProduction,
    sameSite: isProduction ? 'strict' : 'lax',
    path:     '/',
  };

  res.cookie('accessToken', result.accessToken, {
    ...cookieBase,
    maxAge: 15 * 60 * 1000, // 15 mins
  });

  res.cookie('refreshToken', result.refreshToken, {
    ...cookieBase,
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  });

  return new ApiResponse(
    200,
    { user: result.user, profile: result.profile, accessToken: result.accessToken },
    'Login successful'
  ).send(res);
});


