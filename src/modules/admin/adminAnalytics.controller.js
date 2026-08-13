import User from '../user/user.model.js';
import Appointment from '../appointment/appointment.model.js';
import LabBooking from '../lab/labBooking.model.js';
import WalletLedger from '../doctor/walletLedger.model.js';
import Referral from '../referral/referral.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

// Helper to compute start date from range (7d, 30d, 90d)
const getStartDateFromRange = (range = '30d') => {
  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
};

/**
 * GET /api/v1/admin/analytics/user-growth
 * Daily user signup counts aggregated from MongoDB User model.
 */
export const getAdminUserGrowth = asyncHandler(async (req, res) => {
  const { range = '30d' } = req.query;
  const startDate = getStartDateFromRange(range);

  const agg = await User.aggregate([
    { $match: { createdAt: { $gte: startDate } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
        count: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const growthData = agg.map((item) => ({
    date: item._id,
    signups: item.count,
  }));

  return sendSuccess(res, {
    message: 'User growth analytics fetched',
    data: { range, growth: growthData },
  });
});

/**
 * GET /api/v1/admin/analytics/appointment-funnel
 * Appointment count breakdown per status in date range.
 */
export const getAdminAppointmentFunnel = asyncHandler(async (req, res) => {
  const { range = '30d' } = req.query;
  const startDate = getStartDateFromRange(range);

  const agg = await Appointment.aggregate([
    { $match: { createdAt: { $gte: startDate } } },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
      },
    },
  ]);

  const funnelMap = Object.fromEntries(agg.map((item) => [item._id, item.count]));

  const funnelData = [
    { stage: 'Pending Payment', count: funnelMap.pending_payment || 0 },
    { stage: 'Booked', count: funnelMap.booked || 0 },
    { stage: 'Confirmed', count: funnelMap.confirmed || 0 },
    { stage: 'Completed', count: funnelMap.completed || 0 },
    { stage: 'Cancelled', count: funnelMap.cancelled || 0 },
    { stage: 'Expired', count: funnelMap.expired || 0 },
  ];

  return sendSuccess(res, {
    message: 'Appointment funnel analytics fetched',
    data: { range, funnel: funnelData },
  });
});

/**
 * GET /api/v1/admin/analytics/revenue
 * Daily revenue breakdown across Consultations, Lab Bookings, and Referrals.
 */
export const getAdminRevenueAnalytics = asyncHandler(async (req, res) => {
  const { range = '30d' } = req.query;
  const startDate = getStartDateFromRange(range);

  const [consultations, labBookings, referralLedger] = await Promise.all([
    Appointment.aggregate([
      { $match: { paymentStatus: 'paid', createdAt: { $gte: startDate } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$fee' },
        },
      },
    ]),
    LabBooking.aggregate([
      { $match: { paymentStatus: 'paid', createdAt: { $gte: startDate } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$pricing.totalAmount' },
        },
      },
    ]),
    WalletLedger.aggregate([
      { $match: { type: 'referral_credit', status: 'settled', createdAt: { $gte: startDate } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$amount' },
        },
      },
    ]),
  ]);

  const dateMap = new Map();

  const ensureDate = (d) => {
    if (!dateMap.has(d)) {
      dateMap.set(d, { date: d, consultations: 0, labs: 0, referrals: 0, total: 0 });
    }
    return dateMap.get(d);
  };

  consultations.forEach((c) => {
    const item = ensureDate(c._id);
    item.consultations = c.revenue;
    item.total += c.revenue;
  });

  labBookings.forEach((l) => {
    const item = ensureDate(l._id);
    item.labs = l.revenue;
    item.total += l.revenue;
  });

  referralLedger.forEach((r) => {
    const item = ensureDate(r._id);
    item.referrals = r.revenue;
    item.total += r.revenue;
  });

  const revenueData = Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  return sendSuccess(res, {
    message: 'Revenue analytics fetched',
    data: { range, revenue: revenueData },
  });
});

/**
 * GET /api/v1/admin/analytics/export?type=users|appointments|revenue|referrals&range=
 * Streams CSV data download for selected type and range.
 */
export const exportAdminCSV = asyncHandler(async (req, res) => {
  const { type = 'appointments', range = '30d' } = req.query;
  const startDate = getStartDateFromRange(range);

  let csvContent = '';
  const fileName = `knockmedic-${type}-${range}.csv`;

  if (type === 'users') {
    const users = await User.find({ createdAt: { $gte: startDate } }).select('name email phone role createdAt').lean();
    csvContent = 'Name,Email,Phone,Role,Created At\n';
    users.forEach((u) => {
      csvContent += `"${u.name || ''}","${u.email || ''}","${u.phone || ''}","${u.role || 'patient'}","${u.createdAt}"\n`;
    });
  } else if (type === 'appointments') {
    const appointments = await Appointment.find({ createdAt: { $gte: startDate } }).lean();
    csvContent = 'Doctor Name,Specialization,Patient Name,Patient Phone,Date,Time,Mode,Fee,Payment Status,Status,Created At\n';
    appointments.forEach((a) => {
      csvContent += `"${a.doctorName || ''}","${a.specialization || ''}","${a.patient?.name || ''}","${a.patient?.phone || ''}","${a.dateKey || ''}","${a.startTime || ''}","${a.consultationMode || ''}",${a.fee || 0},"${a.paymentStatus || ''}","${a.status || ''}","${a.createdAt}"\n`;
    });
  } else if (type === 'referrals') {
    const referrals = await Referral.find({ createdAt: { $gte: startDate } }).lean();
    csvContent = 'Referring Doctor,Target Name,Target Type,Patient Name,Visit Status,Flagged,Created At\n';
    referrals.forEach((r) => {
      csvContent += `"${r.fromDoctorName || ''}","${r.targetName || ''}","${r.targetType || ''}","${r.patient?.name || ''}","${r.status || ''}",${r.flagged ? 'YES' : 'NO'},"${r.createdAt}"\n`;
    });
  } else if (type === 'revenue') {
    const appointments = await Appointment.find({ paymentStatus: 'paid', createdAt: { $gte: startDate } }).lean();
    csvContent = 'Type,Reference ID,Provider/Doctor,Amount,Date\n';
    appointments.forEach((a) => {
      csvContent += `"Consultation","${a._id}","${a.doctorName || ''}",${a.fee || 0},"${a.createdAt}"\n`;
    });
  } else {
    throw ApiError.badRequest('Invalid export type requested');
  }

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  return res.status(200).send(csvContent);
});
