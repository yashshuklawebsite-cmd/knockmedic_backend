import asyncHandler from '../../utils/asyncHandler.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import { buildPaginationMeta, escapeRegex } from '../../utils/query.util.js';
import Payment from '../payment/payment.model.js';
import {
  isCashfreeConfigured,
  getCashfreeOrderStatus,
  getCashfreeOrderPayments,
  extractCashfreePaymentSnapshot,
} from '../../config/cashfree.js';
import { logAdminAction } from './auditLogger.js';

/**
 * Sync or import a single Cashfree order against Cashfree REST API.
 */
async function syncSinglePayment(payment) {
  if (!payment?.cashfreeOrderId) return { updated: false, reason: 'No cashfreeOrderId' };

  const [orderStatus, attempts] = await Promise.all([
    getCashfreeOrderStatus(payment.cashfreeOrderId),
    getCashfreeOrderPayments(payment.cashfreeOrderId).catch(() => []),
  ]);

  const snap = extractCashfreePaymentSnapshot(orderStatus, attempts, payment);

  const changed =
    snap.cfStatus !== payment.cfOrderStatus ||
    snap.nextStatus !== payment.status ||
    snap.nextPaymentId !== payment.cashfreePaymentId ||
    snap.nextMethod !== payment.paymentMethod;

  if (changed) {
    payment.cfOrderStatus = snap.cfStatus;
    payment.status = snap.nextStatus;
    payment.cashfreePaymentId = snap.nextPaymentId;
    payment.paymentMethod = snap.nextMethod;
    payment.paidAt = snap.nextPaidAt;
    await payment.save();
  }

  return { updated: changed, status: payment.status };
}

/**
 * Import an existing Cashfree order by orderId when not yet saved in MongoDB.
 */
async function importCashfreeOrderById(cleanOrderId) {
  const [orderStatus, attempts] = await Promise.all([
    getCashfreeOrderStatus(cleanOrderId),
    getCashfreeOrderPayments(cleanOrderId).catch(() => []),
  ]);

  if (!orderStatus?.order_id) {
    throw ApiError.notFound(`Order "${cleanOrderId}" was not found in Cashfree (${orderStatus?.message || 'invalid order ID'}).`);
  }

  const snap = extractCashfreePaymentSnapshot(orderStatus, attempts, { status: 'created' });
  const notePurpose = ['camp', 'appointment', 'video', 'lab', 'consultation'].includes(orderStatus.order_note)
    ? orderStatus.order_note
    : (cleanOrderId.includes('_camp_') ? 'camp' : 'appointment');
  const customer = orderStatus.customer_details || {};
  const amount = Number(orderStatus.order_amount || 0);

  const doc = await Payment.create({
    userId: null,
    purpose: notePurpose,
    referenceId: null,
    referenceModel: notePurpose === 'camp' ? 'CampEvent' : 'Appointment',
    eventName:
      notePurpose === 'camp'
        ? 'Heart & Bone Health Screening Camp'
        : `${notePurpose.charAt(0).toUpperCase()}${notePurpose.slice(1)} Payment`,
    customerName: customer.customer_name || 'KnockMedic User',
    customerEmail: customer.customer_email || undefined,
    customerPhone: customer.customer_phone || undefined,
    amount,
    amountPaise: Math.round(amount * 100),
    currency: orderStatus.order_currency || 'INR',
    receipt: cleanOrderId,
    cashfreeOrderId: orderStatus.order_id,
    cashfreePaymentId: snap.nextPaymentId,
    cfOrderStatus: snap.cfStatus,
    paymentMethod: snap.nextMethod,
    status: snap.nextStatus,
    paidAt: snap.nextPaidAt,
  });

  return { updated: true, status: doc.status };
}

/**
 * GET /api/v1/admin/events/payments
 * Lists all Cashfree payments received from users (including camp event registrations and bookings).
 */
export const getAdminEventPayments = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 15), 100);
  const skip = (page - 1) * limit;

  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
  const purposeFilter = typeof req.query.purpose === 'string' ? req.query.purpose.trim() : 'all';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  const baseMatch = {
    cashfreeOrderId: { $exists: true, $nin: [null, ''] },
  };

  if (statusFilter && statusFilter !== 'all') {
    baseMatch.status = statusFilter;
  }

  if (purposeFilter && purposeFilter !== 'all') {
    baseMatch.purpose = purposeFilter;
  }

  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    baseMatch.$or = [
      { cashfreeOrderId: rx },
      { cashfreePaymentId: rx },
      { customerName: rx },
      { customerEmail: rx },
      { customerPhone: rx },
      { eventName: rx },
      { couponCode: rx },
      { receipt: rx },
    ];
  }

  const allCashfreeFilter = {
    cashfreeOrderId: { $exists: true, $nin: [null, ''] },
  };

  const [paymentsRaw, total, summaryAgg] = await Promise.all([
    Payment.find(baseMatch)
      .populate('userId', 'name email phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Payment.countDocuments(baseMatch),
    Payment.aggregate([
      { $match: allCashfreeFilter },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalCollectedAmount: {
            $sum: { $cond: [{ $eq: ['$status', 'paid'] }, '$amount', 0] },
          },
          paidCount: {
            $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 1, 0] },
          },
          pendingCount: {
            $sum: { $cond: [{ $eq: ['$status', 'created'] }, 1, 0] },
          },
          failedCount: {
            $sum: {
              $cond: [{ $in: ['$status', ['failed', 'refunded']] }, 1, 0],
            },
          },
          campPaidAmount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$purpose', 'camp'] }, { $eq: ['$status', 'paid'] }] },
                '$amount',
                0,
              ],
            },
          },
          campPaidCount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$purpose', 'camp'] }, { $eq: ['$status', 'paid'] }] },
                1,
                0,
              ],
            },
          },
          campTotalOrders: {
            $sum: { $cond: [{ $eq: ['$purpose', 'camp'] }, 1, 0] },
          },
          totalDiscountAmount: {
            $sum: {
              $cond: [{ $eq: ['$status', 'paid'] }, { $ifNull: ['$discountAmount', 0] }, 0],
            },
          },
        },
      },
    ]),
  ]);

  const payments = paymentsRaw.map((p) => {
    const populatedUser = p.userId && typeof p.userId === 'object' ? p.userId : null;
    return {
      _id: p._id,
      cashfreeOrderId: p.cashfreeOrderId,
      cashfreePaymentId: p.cashfreePaymentId || null,
      cfOrderStatus: p.cfOrderStatus || null,
      purpose: p.purpose,
      eventName:
        p.eventName ||
        (p.purpose === 'camp'
          ? 'Heart & Bone Health Screening Camp'
          : `${p.purpose.charAt(0).toUpperCase()}${p.purpose.slice(1)} Payment`),
      customerName: p.customerName || populatedUser?.name || 'KnockMedic User',
      customerEmail: p.customerEmail || populatedUser?.email || '—',
      customerPhone: p.customerPhone || populatedUser?.phone || '—',
      amount: p.amount,
      currency: p.currency || 'INR',
      couponCode: p.couponCode || null,
      discountAmount: p.discountAmount || 0,
      paymentMethod: p.paymentMethod || null,
      status: p.status,
      paidAt: p.paidAt || null,
      createdAt: p.createdAt,
    };
  });

  const rawSummary = summaryAgg[0] || {};
  const summary = {
    totalOrders: rawSummary.totalOrders || 0,
    totalCollectedAmount: rawSummary.totalCollectedAmount || 0,
    paidCount: rawSummary.paidCount || 0,
    pendingCount: rawSummary.pendingCount || 0,
    failedCount: rawSummary.failedCount || 0,
    campPaidAmount: rawSummary.campPaidAmount || 0,
    campPaidCount: rawSummary.campPaidCount || 0,
    campTotalOrders: rawSummary.campTotalOrders || 0,
    totalDiscountAmount: rawSummary.totalDiscountAmount || 0,
    gatewayConfigured: isCashfreeConfigured(),
  };

  return sendSuccess(res, {
    message: 'Cashfree event payments retrieved',
    data: {
      payments,
      summary,
      pagination: buildPaginationMeta(total, page, limit),
    },
  });
});

/**
 * POST /api/v1/admin/events/payments/sync
 * Reconciles pending Cashfree orders (or a specified orderId) against live Cashfree status API.
 */
export const syncAdminCashfreePayments = asyncHandler(async (req, res) => {
  if (!isCashfreeConfigured()) {
    throw ApiError.badRequest('Cashfree credentials are not configured on the backend server.');
  }

  const { orderId } = req.body || {};
  let targets = [];

  if (orderId) {
    const cleanOrderId = String(orderId).trim();
    const doc = await Payment.findOne({ cashfreeOrderId: cleanOrderId });
    if (doc) {
      targets = [doc];
    } else {
      const imported = await importCashfreeOrderById(cleanOrderId);
      await logAdminAction({
        req,
        action: 'CASHFREE_ORDER_IMPORTED',
        targetType: 'payment',
        details: { orderId: cleanOrderId, status: imported.status },
      });
      return sendSuccess(res, {
        message: `Imported Cashfree order ${cleanOrderId} (${imported.status}).`,
        data: {
          checked: 1,
          updatedCount: 1,
          paidCount: imported.status === 'paid' ? 1 : 0,
        },
      });
    }
  } else {
    targets = await Payment.find({
      cashfreeOrderId: { $exists: true, $nin: [null, ''] },
      status: 'created',
    })
      .sort({ createdAt: -1 })
      .limit(25);
  }

  let updatedCount = 0;
  let paidCount = 0;

  for (const payment of targets) {
    try {
      const result = await syncSinglePayment(payment);
      if (result.updated) updatedCount += 1;
      if (result.status === 'paid') paidCount += 1;
    } catch {
      // Skip individual unreachable sandbox/stale orders without aborting batch sync
    }
  }

  await logAdminAction({
    req,
    action: 'CASHFREE_PAYMENTS_SYNCED',
    targetType: 'payment',
    details: { checked: targets.length, updatedCount, paidCount, orderId: orderId || null },
  });

  return sendSuccess(res, {
    message: `Checked ${targets.length} Cashfree order(s); ${updatedCount} updated.`,
    data: {
      checked: targets.length,
      updatedCount,
      paidCount,
    },
  });
});
