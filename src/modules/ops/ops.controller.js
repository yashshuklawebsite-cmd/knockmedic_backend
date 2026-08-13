import Hospital from '../hospital/hospital.model.js';
import '../doctor/doctor.model.js';
import '../lab/lab.model.js';
import '../user/user.model.js';
import { notify } from '../notification/notification.service.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import logger from '../../utils/logger.js';

// ─── GET /api/v1/ops/hospitals/pending ─────────────────────────────────────────
// Returns two distinct review groups: New Onboarding Submissions vs. Active Hospital Field Changes
export const listPendingOpsHospitals = asyncHandler(async (req, res) => {
  const [newSubmissions, pendingFieldChanges] = await Promise.all([
    // Group 1: New initial onboarding applications pending ops review or changes requested
    Hospital.find({
      status: { $in: ['pending_review', 'changes_requested'] },
    })
      .populate('userId', 'name email phone avatar role')
      .populate('linkedDoctors', 'name specialization medicalRegistrationNumber')
      .populate('linkedLab', 'name type phone email')
      .populate('verifiedBy', 'name email')
      .sort({ updatedAt: -1 })
      .lean(),

    // Group 2: Already-active hospitals with incremental sensitive-field edit requests
    Hospital.find({
      status: 'active',
      pendingChanges: { $ne: null },
      'pendingChanges.status': 'pending',
    })
      .populate('userId', 'name email phone avatar role')
      .populate('linkedDoctors', 'name specialization medicalRegistrationNumber')
      .populate('linkedLab', 'name type phone email')
      .populate('verifiedBy', 'name email')
      .sort({ 'pendingChanges.submittedAt': -1 })
      .lean(),
  ]);

  return sendSuccess(res, {
    message: 'Pending ops review queue retrieved',
    data: {
      newSubmissions,
      pendingFieldChanges,
      counts: {
        newSubmissions: newSubmissions.length,
        pendingFieldChanges: pendingFieldChanges.length,
        total: newSubmissions.length + pendingFieldChanges.length,
      },
    },
  });
});

// ─── GET /api/v1/ops/hospitals ────────────────────────────────────────────────
// Generic list query supporting search, pagination, and status filters for ops
export const listOpsHospitals = asyncHandler(async (req, res) => {
  const { status = 'all', page = 1, limit = 20, search } = req.query;

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = Math.min(parseInt(limit, 10) || 20, 50);
  const skip = (pageNum - 1) * limitNum;

  const filter = {};
  if (status && status !== 'all') {
    filter.status = status;
  }

  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { contactPerson: rx }, { phone: rx }, { email: rx }, { 'address.city': rx }];
  }

  const [hospitals, total] = await Promise.all([
    Hospital.find(filter)
      .populate('userId', 'name email phone avatar role')
      .populate('linkedDoctors', 'name specialization medicalRegistrationNumber')
      .populate('linkedLab', 'name type phone email')
      .populate('verifiedBy', 'name email')
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Hospital.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Hospitals list retrieved for ops review',
    data: {
      hospitals,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

// ─── GET /api/v1/ops/hospitals/:id ────────────────────────────────────────────
// Detailed inspection view of a single hospital application / profile
export const getOpsHospitalById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const hospital = await Hospital.findById(id)
    .populate('userId', 'name email phone avatar role')
    .populate('linkedDoctors', 'name specialization medicalRegistrationNumber phone email')
    .populate('linkedLab', 'name type phone email address')
    .populate('verifiedBy', 'name email')
    .lean();

  if (!hospital) {
    throw ApiError.notFound('Hospital not found');
  }

  return sendSuccess(res, {
    message: 'Hospital details retrieved for ops review',
    data: { hospital },
  });
});

// ─── POST/PATCH /api/v1/ops/hospitals/:id/approve ─────────────────────────────
// Handles both Fresh Onboarding Approval and Pending Sensitive Changes Merge
export const approveHospital = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { context } = req.body || {}; // optional hint: 'onboarding' | 'pending_changes'

  const hospital = await Hospital.findById(id);
  if (!hospital) {
    throw ApiError.notFound('Hospital not found');
  }

  const isPendingChangesReview =
    context === 'pending_changes' ||
    (hospital.status === 'active' && hospital.pendingChanges && hospital.pendingChanges.status === 'pending');

  if (isPendingChangesReview) {
    // Context A: Incremental Sensitive Field Edit Review on an active hospital
    const changes = hospital.pendingChanges;
    if (changes) {
      if (changes.registrationNumber) {
        hospital.registrationNumber = changes.registrationNumber;
      }
      if (changes.documents) {
        hospital.documents = { ...(hospital.documents || {}), ...changes.documents };

        // Update documentsMeta statuses to approved for updated documents
        if (hospital.documentsMeta && hospital.documentsMeta.length) {
          for (const key of Object.keys(changes.documents)) {
            const metaItem = hospital.documentsMeta.find((m) => m.type === key);
            if (metaItem) {
              metaItem.status = 'approved';
              metaItem.url = changes.documents[key];
              metaItem.rejectionReason = null;
            }
          }
        }
      }
    }

    // Clear pending changes
    hospital.pendingChanges = null;
    hospital.verifiedBy = req.user._id;
    hospital.verifiedAt = new Date();

    await hospital.save();

    // Invalidate Redis caches
    if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
    await cache.del(`hospital:${hospital._id}`);

    logger.info(`Ops user ${req.user._id} approved sensitive changes for hospital ${hospital._id} (${hospital.name})`);

    // Notify hospital admin
    if (hospital.userId) {
      notify({
        userId: hospital.userId,
        title: 'Sensitive Changes Approved',
        body: `Your updated registration/compliance details for ${hospital.name} have been approved by Operations.`,
        type: 'ops_message',
        relatedId: hospital._id,
        relatedModel: 'Hospital',
        data: { kind: 'ops_changes_approved', status: 'active' },
      });
    }

    return sendSuccess(res, {
      message: `Pending changes for hospital '${hospital.name}' approved and merged into live profile`,
      data: { hospital },
    });
  }

  // Context B: Fresh Onboarding Application Review (pending_review -> active)
  hospital.status = 'active';
  hospital.isVerified = true;
  hospital.isActive = true;
  hospital.rejectionReason = null;
  hospital.verifiedBy = req.user._id;
  hospital.verifiedAt = new Date();

  // Approve all attached documents in documentsMeta
  if (hospital.documentsMeta && hospital.documentsMeta.length) {
    for (const doc of hospital.documentsMeta) {
      doc.status = 'approved';
      doc.rejectionReason = null;
    }
  }

  await hospital.save();

  // Invalidate Redis caches
  if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
  await cache.del(`hospital:${hospital._id}`);

  logger.info(`Ops user ${req.user._id} approved fresh hospital onboarding ${hospital._id} (${hospital.name})`);

  if (hospital.userId) {
    notify({
      userId: hospital.userId,
      title: 'Facility Approved by Operations',
      body: `Congratulations! ${hospital.name} has been reviewed and approved by KnockMedic Operations. Your facility is now active.`,
      type: 'ops_message',
      relatedId: hospital._id,
      relatedModel: 'Hospital',
      data: { kind: 'ops_approval', status: 'active' },
    });
  }

  return sendSuccess(res, {
    message: `Hospital '${hospital.name}' has been approved and activated`,
    data: { hospital },
  });
});

// ─── POST/PATCH /api/v1/ops/hospitals/:id/reject ──────────────────────────────
// Handles both Fresh Onboarding Rejection and Pending Changes Discard
export const rejectHospital = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { reason, context } = req.body || {};

  if (!reason || !reason.trim()) {
    throw ApiError.badRequest('Rejection reason is required');
  }

  const hospital = await Hospital.findById(id);
  if (!hospital) {
    throw ApiError.notFound('Hospital not found');
  }

  const isPendingChangesReview =
    context === 'pending_changes' ||
    (hospital.status === 'active' && hospital.pendingChanges && hospital.pendingChanges.status === 'pending');

  if (isPendingChangesReview) {
    // Context A: Discard pending sensitive changes on an active hospital without revoking active status
    hospital.pendingChanges = null;
    hospital.verifiedBy = req.user._id;
    hospital.verifiedAt = new Date();

    await hospital.save();

    // Invalidate Redis caches
    if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
    await cache.del(`hospital:${hospital._id}`);

    logger.info(`Ops user ${req.user._id} rejected pending changes for hospital ${hospital._id}: ${reason}`);

    if (hospital.userId) {
      notify({
        userId: hospital.userId,
        title: 'Sensitive Changes Rejected',
        body: `Your requested profile changes for ${hospital.name} were rejected by Operations. Reason: ${reason.trim()}`,
        type: 'ops_message',
        relatedId: hospital._id,
        relatedModel: 'Hospital',
        data: { kind: 'ops_changes_rejected', status: 'active', reason: reason.trim() },
      });
    }

    return sendSuccess(res, {
      message: `Pending changes for hospital '${hospital.name}' rejected and discarded. Live profile remains active.`,
      data: { hospital },
    });
  }

  // Context B: Fresh Onboarding Rejection (pending_review -> rejected)
  hospital.status = 'rejected';
  hospital.rejectionReason = reason.trim();
  hospital.verifiedBy = req.user._id;
  hospital.verifiedAt = new Date();

  await hospital.save();

  // Invalidate Redis caches
  if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
  await cache.del(`hospital:${hospital._id}`);

  logger.info(`Ops user ${req.user._id} rejected hospital application ${hospital._id}: ${reason}`);

  if (hospital.userId) {
    notify({
      userId: hospital.userId,
      title: 'Facility Application Update',
      body: `Your facility onboarding for ${hospital.name} was rejected. Reason: ${reason.trim()}`,
      type: 'ops_message',
      relatedId: hospital._id,
      relatedModel: 'Hospital',
      data: { kind: 'ops_rejection', status: 'rejected', reason: reason.trim() },
    });
  }

  return sendSuccess(res, {
    message: `Hospital '${hospital.name}' application rejected`,
    data: { hospital },
  });
});

// ─── POST/PATCH /api/v1/ops/hospitals/:id/request-changes ─────────────────────
// Requests corrections from the hospital (pending_review -> changes_requested)
export const requestHospitalChanges = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { reason } = req.body || {};

  if (!reason || !reason.trim()) {
    throw ApiError.badRequest('Change request reason is required');
  }

  const hospital = await Hospital.findById(id);
  if (!hospital) {
    throw ApiError.notFound('Hospital not found');
  }

  hospital.status = 'changes_requested';
  hospital.rejectionReason = reason.trim();
  hospital.verifiedBy = req.user._id;
  hospital.verifiedAt = new Date();

  await hospital.save();

  // Invalidate Redis caches
  if (hospital.userId) await cache.del(`hospital:me:${hospital.userId}`);
  await cache.del(`hospital:${hospital._id}`);

  logger.info(`Ops user ${req.user._id} requested changes for hospital ${hospital._id}: ${reason}`);

  if (hospital.userId) {
    notify({
      userId: hospital.userId,
      title: 'Operations Requested Facility Changes',
      body: `Action required for ${hospital.name}: ${reason.trim()}`,
      type: 'ops_message',
      relatedId: hospital._id,
      relatedModel: 'Hospital',
      data: { kind: 'ops_changes_requested', status: 'changes_requested', reason: reason.trim() },
    });
  }

  return sendSuccess(res, {
    message: `Changes requested for hospital '${hospital.name}'`,
    data: { hospital },
  });
});
