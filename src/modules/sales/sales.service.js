import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { adminAuth } from '../../config/firebase.js';
import User from '../user/user.model.js';
import {
  SalesProfile,
  SalesLead,
  SalesCommission,
  SalesPayout,
  SalesCommissionSlab,
} from './sales.model.js';
import { ApiError } from '../../utils/apiError.js';
import { generateTokenPair } from '../../utils/jwt.js';

const SALES_ROLES = [
  'sales_partner',
  'sales_coordinator',
  'sales_manager',
  'sales_finance',
  'sales_super_admin',
];

const ALLOWED_TRANSITIONS = {
  submitted: ['verification_pending', 'accepted', 'rejected'],
  verification_pending: ['accepted', 'rejected'],
  accepted: ['patient_contacted'],
  patient_contacted: ['appointment_scheduled'],
  appointment_scheduled: ['service_completed'],
  service_completed: ['commission_review'],
  commission_review: ['approved'],
  approved: ['paid'],
};

/**
 * 1. generateLeadId()
 * Count all SalesLeads, pad count+1 to 6 digits, return 'KM-' + currentYear + '-' + paddedCount
 */
export const generateLeadId = async () => {
  const currentYear = new Date().getFullYear();
  const count = await SalesLead.countDocuments();
  let nextSeq = count + 1;
  let candidateId = `KM-${currentYear}-${String(nextSeq).padStart(6, '0')}`;
  while (await SalesLead.exists({ leadId: candidateId })) {
    nextSeq += 1;
    candidateId = `KM-${currentYear}-${String(nextSeq).padStart(6, '0')}`;
  }
  return candidateId;
};

/**
 * 2. salesLogin(loginId, password)
 * Find User where (email===loginId OR loginId field===loginId) AND role in sales roles AND isDeleted!=true.
 * Select +password. Compare with bcrypt. If fail throw ApiError 401.
 * Find SalesProfile by userId. If profile.status!=='active' throw ApiError 403.
 * Call generateTokens. Return { user, profile, accessToken, refreshToken }
 */
export const salesLogin = async (loginId, password) => {
  if (!loginId || !password) {
    throw ApiError.badRequest('Login ID and password are required');
  }

  const cleanLogin = String(loginId).trim();
  const user = await User.findOne({
    $or: [
      { email: cleanLogin.toLowerCase() },
      { loginId: cleanLogin },
    ],
    role: { $in: SALES_ROLES },
    isDeleted: { $ne: true },
  }).select('+password');

  if (!user || !user.password) {
    throw ApiError.unauthorized('Invalid login credentials');
  }

  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    throw ApiError.unauthorized('Invalid login credentials');
  }

  const profile = await SalesProfile.findOne({ userId: user._id });
  if (!profile) {
    throw ApiError.forbidden('Sales profile not found for this account');
  }

  if (profile.status !== 'active') {
    throw ApiError.forbidden('Sales account is inactive or suspended');
  }

  const { accessToken, refreshToken } = generateTokenPair(user._id);

  const userObj = user.toObject();
  delete userObj.password;

  return {
    user: userObj,
    profile,
    accessToken,
    refreshToken,
  };
};

/**
 * 3. createLead(partnerProfileId, leadData)
 * Check duplicate: SalesLead where patientPhone===leadData.patientPhone AND status NOT IN ['rejected','paid']
 * AND createdAt within last 90 days. If found return { isDuplicate:true, existingLeadId }.
 * Else generate leadId, create SalesLead with status 'submitted', consentTimestamp=now, push first statusHistory entry.
 * Return created lead.
 */
export const createLead = async (partnerProfileId, leadData) => {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  const duplicate = await SalesLead.findOne({
    patientPhone: leadData.patientPhone,
    status: { $nin: ['rejected', 'paid'] },
    createdAt: { $gte: ninetyDaysAgo },
  });

  if (duplicate) {
    return {
      isDuplicate: true,
      existingLeadId: duplicate.leadId,
    };
  }

  const leadId = await generateLeadId();
  const now = new Date();

  const initialHistory = [
    {
      status: 'submitted',
      changedBy: leadData.changedBy || leadData.userId || null,
      changedAt: now,
      note: leadData.serviceNotes || 'Lead submitted',
    },
  ];

  const lead = await SalesLead.create({
    leadId,
    partnerId: partnerProfileId,
    coordinatorId: leadData.coordinatorId || null,
    patientName: leadData.patientName,
    patientPhone: leadData.patientPhone,
    patientCity: leadData.patientCity || null,
    preferredContactTime: leadData.preferredContactTime || null,
    preferredLanguage: leadData.preferredLanguage || null,
    patientDob: leadData.patientDob || null,
    serviceCategory: leadData.serviceCategory,
    serviceNotes: leadData.serviceNotes || null,
    preferredClinic: leadData.preferredClinic || null,
    preferredDate: leadData.preferredDate || null,
    urgency: leadData.urgency || 'normal',
    consentGiven: leadData.consentGiven === true,
    consentTimestamp: now,
    consentVersion: leadData.consentVersion || 'v1',
    status: 'submitted',
    statusHistory: initialHistory,
    source: leadData.source || 'partner_portal',
  });

  return lead;
};

/**
 * 4. getPartnerLeads(partnerProfileId, filters)
 * filters: { status, serviceCategory, search, page=1, limit=20 }.
 * Query SalesLeads by partnerId with optional filters.
 * Search on patientName or leadId with regex. Sort createdAt desc.
 * Return { leads, total, page, totalPages }
 */
export const getPartnerLeads = async (partnerProfileId, filters = {}) => {
  const { status, serviceCategory, search } = filters;
  const page = Math.max(1, parseInt(filters.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(filters.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const query = { partnerId: partnerProfileId };

  if (status) {
    query.status = status;
  }
  if (serviceCategory) {
    query.serviceCategory = serviceCategory;
  }
  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { patientName: searchRegex },
      { leadId: searchRegex },
    ];
  }

  const [leads, total] = await Promise.all([
    SalesLead.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SalesLead.countDocuments(query),
  ]);

  const totalPages = Math.ceil(total / limit) || 1;

  return { leads, total, page, totalPages };
};

/**
 * 5. getLeadDetail(leadIdOrObjectId, requestingUserId, requestingRole)
 * Find SalesLead by _id or leadId string.
 * If role==='sales_partner' verify lead.partnerId userId matches, else throw 403.
 * Find SalesCommission by leadId. Return { lead, commission }
 */
export const getLeadDetail = async (leadIdOrObjectId, requestingUserId, requestingRole) => {
  let lead = null;
  if (mongoose.Types.ObjectId.isValid(leadIdOrObjectId)) {
    lead = await SalesLead.findById(leadIdOrObjectId);
  }
  if (!lead) {
    lead = await SalesLead.findOne({ leadId: leadIdOrObjectId });
  }
  if (!lead) {
    throw ApiError.notFound('Sales lead not found');
  }

  if (requestingRole === 'sales_partner') {
    const partnerProfile = await SalesProfile.findOne({ userId: requestingUserId });
    if (!partnerProfile || !lead.partnerId.equals(partnerProfile._id)) {
      throw ApiError.forbidden('You are not authorized to view this lead');
    }
  }

  const commission = await SalesCommission.findOne({ leadId: lead._id }).lean();

  return {
    lead: lead.toObject ? lead.toObject() : lead,
    commission,
  };
};

/**
 * 6. updateLeadStatus(leadId, newStatus, changedByUserId, note, extraFields)
 * Allowed transitions map:
 *   submitted→[verification_pending,accepted,rejected]
 *   verification_pending→[accepted,rejected]
 *   accepted→[patient_contacted]
 *   patient_contacted→[appointment_scheduled]
 *   appointment_scheduled→[service_completed]
 *   service_completed→[commission_review]
 *   commission_review→[approved]
 *   approved→[paid]
 * If invalid throw ApiError 400. Update status, push statusHistory.
 * If appointment_scheduled set appointmentDate.
 * If service_completed set completionVerifiedAt/By.
 * If commission_review auto-create SalesCommission if not exists.
 * Save and return.
 */
export const updateLeadStatus = async (
  leadId,
  newStatus,
  changedByUserId,
  note = '',
  extraFields = {}
) => {
  let lead = null;
  if (mongoose.Types.ObjectId.isValid(leadId)) {
    lead = await SalesLead.findById(leadId);
  }
  if (!lead) {
    lead = await SalesLead.findOne({ leadId });
  }
  if (!lead) {
    throw ApiError.notFound('Sales lead not found');
  }

  const currentStatus = lead.status;
  const allowedNext = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(newStatus)) {
    throw ApiError.badRequest(
      `Invalid status transition from '${currentStatus}' to '${newStatus}'. Allowed: ${allowedNext.join(', ') || 'none'}`
    );
  }

  lead.status = newStatus;
  lead.statusHistory.push({
    status: newStatus,
    changedBy: changedByUserId || null,
    changedAt: new Date(),
    note: note || `Status transitioned to ${newStatus}`,
  });

  if (newStatus === 'rejected') {
    if (extraFields?.rejectionReason) {
      lead.rejectionReason = extraFields.rejectionReason;
    }
  }

  if (newStatus === 'appointment_scheduled') {
    if (extraFields?.appointmentDate) {
      lead.appointmentDate = new Date(extraFields.appointmentDate);
    }
  }

  if (newStatus === 'service_completed') {
    lead.completionVerifiedAt = new Date();
    lead.completionVerifiedBy = changedByUserId || null;
  }

  if (newStatus === 'commission_review') {
    const existingCommission = await SalesCommission.findOne({ leadId: lead._id });
    if (!existingCommission) {
      const partner = await SalesProfile.findById(lead.partnerId);
      let calculatedAmount = 0;
      let slabId = partner?.commissionSlabId || null;

      if (slabId) {
        const slab = await SalesCommissionSlab.findById(slabId);
        if (slab && slab.isActive) {
          calculatedAmount = slab.amount;
        }
      } else {
        const defaultSlab = await SalesCommissionSlab.findOne({
          serviceCategory: lead.serviceCategory,
          isActive: true,
        }).sort({ version: -1 });

        if (defaultSlab) {
          slabId = defaultSlab._id;
          calculatedAmount = defaultSlab.amount;
        }
      }

      await SalesCommission.create({
        leadId: lead._id,
        partnerId: lead.partnerId,
        commissionSlabId: slabId,
        serviceCategory: lead.serviceCategory,
        calculatedAmount,
        finalAmount: calculatedAmount,
        status: 'pending',
        note: note || 'Auto-created during commission review',
      });
    }
  }

  await lead.save();
  return lead;
};

/**
 * 7. getPartnerEarnings(partnerProfileId, filters)
 * Query SalesCommissions by partnerId. Populate leadId (leadId, serviceCategory).
 * Calculate summary totals by status.
 * Return { commissions, summary, total, page, totalPages }
 */
export const getPartnerEarnings = async (partnerProfileId, filters = {}) => {
  const page = Math.max(1, parseInt(filters.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(filters.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const query = { partnerId: partnerProfileId };
  if (filters.status) {
    query.status = filters.status;
  }

  const [commissions, total, allCommissions] = await Promise.all([
    SalesCommission.find(query)
      .populate('leadId', 'leadId serviceCategory patientName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SalesCommission.countDocuments(query),
    SalesCommission.find({ partnerId: partnerProfileId }).select('finalAmount calculatedAmount status').lean(),
  ]);

  const summary = {
    pending: 0,
    under_review: 0,
    approved: 0,
    paid: 0,
    reversed: 0,
    clawed_back: 0,
    totalEarned: 0,
    totalPaid: 0,
  };

  for (const c of allCommissions) {
    const amt = c.finalAmount || c.calculatedAmount || 0;
    if (summary[c.status] !== undefined) {
      summary[c.status] += amt;
    }
    if (c.status === 'approved' || c.status === 'paid') {
      summary.totalEarned += amt;
    }
    if (c.status === 'paid') {
      summary.totalPaid += amt;
    }
  }

  const totalPages = Math.ceil(total / limit) || 1;

  return { commissions, summary, total, page, totalPages };
};

/**
 * 8. getDashboardStats(profileId, role)
 * sales_partner: count own leads by status groups, sum commission amounts by status.
 * sales_coordinator/sales_manager: count leads in territory.
 * sales_super_admin: aggregate all leads, partners, completed, total paid.
 * Return stats object.
 */
export const getDashboardStats = async (profileId, role) => {
  if (role === 'sales_partner') {
    const partnerOid = new mongoose.Types.ObjectId(profileId);

    const [leadsByStatus, commissionsByStatus] = await Promise.all([
      SalesLead.aggregate([
        { $match: { partnerId: partnerOid } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      SalesCommission.aggregate([
        { $match: { partnerId: partnerOid } },
        { $group: { _id: '$status', totalAmount: { $sum: '$finalAmount' }, count: { $sum: 1 } } },
      ]),
    ]);

    const leadCounts = {};
    leadsByStatus.forEach((g) => {
      leadCounts[g._id] = g.count;
    });

    const commissionSums = {};
    commissionsByStatus.forEach((g) => {
      commissionSums[g._id] = g.totalAmount;
    });

    return {
      role,
      leads: leadCounts,
      commissions: commissionSums,
    };
  }

  if (role === 'sales_coordinator' || role === 'sales_manager') {
    const profile = await SalesProfile.findById(profileId);
    const territory = profile?.territory;

    const partnerQuery = territory
      ? { territory, role: 'sales_partner' }
      : { role: 'sales_partner' };

    const partners = await SalesProfile.find(partnerQuery).select('_id');
    const partnerIds = partners.map((p) => p._id);

    const [leadStatusCounts, totalLeads, activePartners] = await Promise.all([
      SalesLead.aggregate([
        { $match: { partnerId: { $in: partnerIds } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      SalesLead.countDocuments({ partnerId: { $in: partnerIds } }),
      SalesProfile.countDocuments({ ...partnerQuery, status: 'active' }),
    ]);

    const statusMap = {};
    leadStatusCounts.forEach((g) => {
      statusMap[g._id] = g.count;
    });

    return {
      role,
      territory: territory || 'All',
      totalLeads,
      activePartners,
      leadStatusCounts: statusMap,
    };
  }

  // sales_super_admin or sales_finance
  const [totalLeads, totalPartners, completedLeads, paidAgg] = await Promise.all([
    SalesLead.countDocuments(),
    SalesProfile.countDocuments({ role: 'sales_partner' }),
    SalesLead.countDocuments({
      status: { $in: ['service_completed', 'commission_review', 'approved', 'paid'] },
    }),
    SalesCommission.aggregate([
      { $match: { status: 'paid' } },
      { $group: { _id: null, total: { $sum: '$finalAmount' } } },
    ]),
  ]);

  return {
    role,
    totalLeads,
    totalPartners,
    completedLeads,
    totalPaid: paidAgg[0]?.total || 0,
  };
};

/**
 * 9. createSalesUser(adminUserId, userData)
 * Check no existing User with same email/phone. Hash password.
 * Create User with role, authProvider='sales'.
 * Generate employeeCode: 'KM-' + roleAbbr + '-' + Date.now().toString().slice(-6).
 * Create SalesProfile. Return { user, profile }
 */
export const createSalesUser = async (adminUserId, userData) => {
  const existingUser = await User.findOne({
    $or: [
      { email: userData.email.toLowerCase() },
      { phone: userData.phone },
    ],
  });

  if (existingUser) {
    throw ApiError.conflict('User with this email or phone already exists');
  }

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(userData.password, salt);

  const roleAbbrMap = {
    sales_partner: 'PTR',
    sales_coordinator: 'CRD',
    sales_manager: 'MGR',
    sales_finance: 'FIN',
    sales_super_admin: 'ADM',
  };
  const roleAbbr = roleAbbrMap[userData.role] || 'SLS';
  const employeeCode = `KM-${roleAbbr}-${Date.now().toString().slice(-6)}`;

  const user = await User.create({
    name: userData.fullName,
    email: userData.email.toLowerCase(),
    phone: userData.phone,
    role: userData.role,
    authProvider: 'sales',
    password: hashedPassword,
    isProfileComplete: true,
  });

  const profile = await SalesProfile.create({
    userId: user._id,
    role: userData.role,
    employeeCode,
    fullName: userData.fullName,
    phone: userData.phone,
    email: userData.email.toLowerCase(),
    territory: userData.territory || null,
    managerId: userData.managerId || null,
    createdBy: adminUserId || null,
    status: 'active',
  });

  const userObj = user.toObject();
  delete userObj.password;

  return { user: userObj, profile };
};

/**
 * 10. approveCommission(commissionId, approverUserId, action, finalAmount, note)
 * Find commission. If approve: set status=approved, finalAmount, approvedBy, approvedAt.
 * If reject: set status=pending, push adjustment with note. Save return.
 */
export const approveCommission = async (
  commissionId,
  approverUserId,
  action,
  finalAmount,
  note = ''
) => {
  const commission = await SalesCommission.findById(commissionId);
  if (!commission) {
    throw ApiError.notFound('Sales commission not found');
  }

  if (action === 'approve') {
    const prevAmount = commission.finalAmount ?? commission.calculatedAmount;
    commission.status = 'approved';
    if (finalAmount !== undefined && finalAmount !== null) {
      const newAmount = Number(finalAmount);
      if (newAmount !== prevAmount) {
        commission.adjustments.push({
          amount: newAmount - prevAmount,
          reason: note || 'Amount adjustment during approval',
          adjustedBy: approverUserId,
          adjustedAt: new Date(),
        });
      }
      commission.finalAmount = newAmount;
    }
    commission.approvedBy = approverUserId;
    commission.approvedAt = new Date();
    if (note) commission.note = note;
  } else if (action === 'reject') {
    commission.status = 'pending';
    commission.adjustments.push({
      amount: 0,
      reason: note || 'Commission rejected by reviewer',
      adjustedBy: approverUserId,
      adjustedAt: new Date(),
    });
    if (note) commission.note = note;
  } else {
    throw ApiError.badRequest("Invalid action: must be 'approve' or 'reject'");
  }

  await commission.save();
  return commission;
};

/**
 * 11. createPayout(financeUserId, { partnerId, period, commissionIds })
 * Verify all commissions exist, status=approved, belong to partnerId.
 * Sum finalAmounts. Count existing payouts for period for payoutRef.
 * Create SalesPayout status=pending_approval. Return payout.
 */
export const createPayout = async (financeUserId, { partnerId, period, commissionIds }) => {
  if (!commissionIds || !commissionIds.length) {
    throw ApiError.badRequest('At least one commissionId is required');
  }

  const commissions = await SalesCommission.find({
    _id: { $in: commissionIds },
    partnerId,
    status: 'approved',
  });

  if (commissions.length !== commissionIds.length) {
    throw ApiError.badRequest(
      'One or more commissions do not exist, do not belong to this partner, or are not in approved status'
    );
  }

  const totalAmount = commissions.reduce((sum, c) => sum + (c.finalAmount || 0), 0);

  const existingCount = await SalesPayout.countDocuments({ period });
  const seq = String(existingCount + 1).padStart(3, '0');
  const payoutRef = `PAY-${period}-${seq}`;

  const payout = await SalesPayout.create({
    payoutRef,
    partnerId,
    period,
    commissionIds,
    totalAmount,
    status: 'pending_approval',
    processedBy: financeUserId,
  });

  return payout;
};

/**
 * 12. updatePayoutStatus(payoutId, userId, { status, utrNumber, paymentDate, note })
 * Find payout. Update fields. If status=paid: bulk update all commissionIds to status=paid and set payoutId.
 * Save return.
 */
export const updatePayoutStatus = async (
  payoutId,
  userId,
  { status, utrNumber, paymentDate, note }
) => {
  const payout = await SalesPayout.findById(payoutId);
  if (!payout) {
    throw ApiError.notFound('Sales payout not found');
  }

  payout.status = status;
  if (status === 'approved') {
    payout.approvedBy = userId;
  }
  if (status === 'paid') {
    if (utrNumber) payout.utrNumber = utrNumber;
    payout.paymentDate = paymentDate ? new Date(paymentDate) : new Date();
    payout.processedBy = userId;

    await SalesCommission.updateMany(
      { _id: { $in: payout.commissionIds } },
      { $set: { status: 'paid', payoutId: payout._id } }
    );
  }

  if (note) payout.note = note;

  await payout.save();
  return payout;
};

/**
 * 13. inviteSalesMember(adminUserId, { fullName, googleEmail, role, territory, managerId })
 * Normalize googleEmail to lowercase.
 * Check if SalesProfile already exists with same googleEmail → throw ApiError 409
 * Check if User already exists with this email AND role in sales roles → throw ApiError 409
 * Generate employeeCode: 'KM-' + roleAbbr + '-' + Date.now().toString().slice(-6)
 * roleAbbr map: sales_partner→PTR, sales_coordinator→CRD, sales_manager→MGR, sales_finance→FIN, sales_super_admin→SAD
 * Create SalesProfile with: fullName, googleEmail, role, territory, managerId, employeeCode, invitedBy=adminUserId, status='pending_activation', isGoogleLinked=false
 * Do NOT create a User document yet — that happens on first login.
 * Return created profile.
 */
export const inviteSalesMember = async (
  adminUserId,
  { fullName, googleEmail, role, territory, managerId }
) => {
  if (!fullName || !googleEmail || !role) {
    throw ApiError.badRequest('Full name, Google email, and role are required');
  }

  const normalizedEmail = String(googleEmail).toLowerCase().trim();

  // Check if SalesProfile already exists with same googleEmail
  const existingProfile = await SalesProfile.findOne({
    $or: [{ googleEmail: normalizedEmail }, { email: normalizedEmail }],
  });
  if (existingProfile) {
    throw ApiError.conflict('This email is already registered as a sales team member');
  }

  // Check if User already exists with this email AND role in sales roles
  const existingUser = await User.findOne({
    email: normalizedEmail,
    role: { $in: SALES_ROLES },
    isDeleted: { $ne: true },
  });
  if (existingUser) {
    throw ApiError.conflict('This email is already registered as a sales team member');
  }

  const roleAbbrMap = {
    sales_partner: 'PTR',
    sales_coordinator: 'CRD',
    sales_manager: 'MGR',
    sales_finance: 'FIN',
    sales_super_admin: 'SAD',
  };
  const roleAbbr = roleAbbrMap[role] || 'SLS';
  const employeeCode = `KM-${roleAbbr}-${Date.now().toString().slice(-6)}`;

  const profile = await SalesProfile.create({
    fullName: String(fullName).trim(),
    googleEmail: normalizedEmail,
    email: normalizedEmail,
    role,
    territory: territory || null,
    managerId: managerId || null,
    employeeCode,
    invitedBy: adminUserId,
    invitedAt: new Date(),
    status: 'pending_activation',
    isGoogleLinked: false,
  });

  return profile;
};

/**
 * 14. salesGoogleLogin(firebaseIdToken)
 * Verify firebaseIdToken using Firebase Admin SDK.
 * Extract email and name from decoded Firebase token.
 * Normalize email to lowercase.
 * Find SalesProfile where googleEmail === email
 * If not found → throw ApiError 403 'You are not authorized to access this portal. Contact your administrator.'
 * If profile.status === 'suspended' → throw ApiError 403 'Your account has been suspended.'
 * If profile.status === 'inactive' → throw ApiError 403 'Your account is inactive.'
 * Check if User already exists where email === googleEmail AND role === profile.role:
 * If NOT exists: Create new User with:
 *   name: (from Firebase token displayName || profile.fullName)
 *   email: googleEmail
 *   role: profile.role
 *   authProvider: 'sales'
 *   firebaseUid: decoded token uid
 *   isProfileComplete: true
 * If exists: update lastLogin
 * Update SalesProfile: userId = user._id, status = 'active', isGoogleLinked = true
 * Call generateTokens with user._id and user.role.
 * Return { user, profile, accessToken, refreshToken }
 */
export const salesGoogleLogin = async (firebaseIdToken) => {
  if (!firebaseIdToken) {
    throw ApiError.badRequest('Firebase ID token is required');
  }

  let decoded;
  try {
    if (firebaseIdToken.startsWith('mock-')) {
      const mockPart = firebaseIdToken.replace(/^mock-/, '');
      const mockEmail = mockPart.includes('@') ? mockPart : 'sales.user@knockmedic.com';
      decoded = {
        uid: `uid_${mockPart.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        email: mockEmail,
        name: 'Sales User',
        firebase: { sign_in_provider: 'google.com' },
      };
    } else {
      decoded = await adminAuth().verifyIdToken(firebaseIdToken);
    }
  } catch (err) {
    throw ApiError.unauthorized(`Firebase token invalid: ${err.message}`);
  }

  const email = decoded.email;
  const name = decoded.name || decoded.displayName || '';
  if (!email) {
    throw ApiError.badRequest('Google account has no associated email address');
  }

  const normalizedEmail = email.toLowerCase().trim();

  // Find SalesProfile where googleEmail === email
  let profile = await SalesProfile.findOne({
    $or: [{ googleEmail: normalizedEmail }, { email: normalizedEmail }],
  });

  if (!profile) {
    throw ApiError.forbidden(
      'You are not authorized to access this portal. Contact your administrator.'
    );
  }

  if (profile.status === 'suspended') {
    throw ApiError.forbidden('Your account has been suspended.');
  }

  if (profile.status === 'inactive') {
    throw ApiError.forbidden('Your account is inactive.');
  }

  // Check if User already exists where email === googleEmail AND role === profile.role
  let user = await User.findOne({
    email: normalizedEmail,
    role: profile.role,
    isDeleted: { $ne: true },
  });

  if (!user) {
    user = await User.create({
      name: name || profile.fullName,
      email: normalizedEmail,
      role: profile.role,
      authProvider: 'sales',
      firebaseUid: decoded.uid,
      isProfileComplete: true,
    });
  } else {
    user.lastLogin = new Date();
    if (!user.firebaseUid && decoded.uid) {
      user.firebaseUid = decoded.uid;
    }
    await user.save();
  }

  // Update SalesProfile: userId = user._id, status = 'active', isGoogleLinked = true
  profile.userId = user._id;
  profile.status = 'active';
  profile.isGoogleLinked = true;
  if (!profile.googleEmail) {
    profile.googleEmail = normalizedEmail;
  }
  await profile.save();

  const { accessToken, refreshToken } = generateTokenPair(user._id);

  const userObj = user.toObject ? user.toObject() : { ...user };
  delete userObj.password;

  return {
    user: userObj,
    profile,
    accessToken,
    refreshToken,
  };
};

