import Lab from './lab.model.js';
import LabBooking from './labBooking.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const startOfWeek = () => {
  const d = startOfToday();
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return d;
};
const startOfMonth = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); };

// Active (not yet terminal) booking statuses.
const ACTIVE = ['pending', 'confirmed', 'sample-collected', 'processing', 'report-ready'];

// ─── GET /api/v1/labs/dashboard?range=7|30|90 ─────────────────────────────────
export const getLabDashboard = asyncHandler(async (req, res) => {
  const lab = await Lab.findOne({ userId: req.user._id });
  if (!lab) throw ApiError.notFound('Lab profile not found');

  const labId = lab._id;
  const now = new Date();
  const range = [7, 30, 90].includes(Number(req.query.range)) ? Number(req.query.range) : 30;
  const rangeStart = startOfToday();
  rangeStart.setDate(rangeStart.getDate() - (range - 1));

  const [revenueAgg, statsAgg, bookingsRange, upcoming, topTests, ledgerSrc] = await Promise.all([
    LabBooking.aggregate([
      { $match: { labId, paymentStatus: 'paid' } },
      {
        $group: {
          _id: null,
          today:     { $sum: { $cond: [{ $gte: ['$scheduledDate', startOfToday()] }, '$totalAmount', 0] } },
          week:      { $sum: { $cond: [{ $gte: ['$scheduledDate', startOfWeek()] }, '$totalAmount', 0] } },
          month:     { $sum: { $cond: [{ $gte: ['$scheduledDate', startOfMonth()] }, '$totalAmount', 0] } },
          available: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, '$totalAmount', 0] } },
          pending:   { $sum: { $cond: [{ $in: ['$status', ACTIVE] }, '$totalAmount', 0] } },
        },
      },
    ]),
    LabBooking.aggregate([
      { $match: { labId } },
      {
        $group: {
          _id: null,
          completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
          active:    { $sum: { $cond: [{ $in: ['$status', ACTIVE] }, 1, 0] } },
        },
      },
    ]),
    LabBooking.find({ labId, scheduledDate: { $gte: rangeStart } })
      .select('scheduledDate status totalAmount paymentStatus')
      .lean(),
    LabBooking.find({ labId, status: { $in: ACTIVE }, scheduledDate: { $gte: now } })
      .sort({ scheduledDate: 1 })
      .limit(3)
      .select('scheduledDate scheduledSlot status bookingType patient tests totalAmount')
      .lean(),
    // Most-booked tests (all time).
    LabBooking.aggregate([
      { $match: { labId } },
      { $unwind: '$tests' },
      { $group: { _id: '$tests.name', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 },
    ]),
    LabBooking.find({ labId, paymentStatus: 'paid' })
      .sort({ updatedAt: -1 })
      .limit(5)
      .select('totalAmount status scheduledDate patient')
      .lean(),
  ]);

  const r = revenueAgg[0] || { today: 0, week: 0, month: 0, available: 0, pending: 0 };
  const st = statsAgg[0] || { completed: 0, cancelled: 0, active: 0 };
  const resolved = st.completed + st.cancelled;
  const pct = (n) => (resolved ? Math.round((n / resolved) * 1000) / 10 : 0);

  const buckets = new Map();
  for (let i = 0; i < range; i++) {
    const d = new Date(rangeStart);
    d.setDate(rangeStart.getDate() + i);
    buckets.set(dayKey(d), { date: dayKey(d), bookings: 0, revenue: 0 });
  }
  for (const b of bookingsRange) {
    const k = dayKey(b.scheduledDate);
    const bucket = buckets.get(k);
    if (!bucket) continue;
    bucket.bookings += 1;
    if (b.paymentStatus === 'paid') bucket.revenue += b.totalAmount || 0;
  }
  const series = Array.from(buckets.values());

  const ledger = ledgerSrc.map((b) => ({
    id: b._id,
    type: 'credit',
    amount: b.totalAmount || 0,
    description: `Booking — ${b.patient?.name || 'Patient'}`,
    status: b.status === 'completed' ? 'available' : 'pending',
    createdAt: b.scheduledDate,
  }));

  lab.vault = {
    availableBalance: r.available,
    pendingBalance: r.pending,
    currency: 'INR',
    ledger,
  };
  await lab.save();

  return sendSuccess(res, {
    data: {
      currency: 'INR',
      lab: { name: lab.name, type: lab.type },
      earnings: { today: r.today, week: r.week, month: r.month },
      vault: {
        availableBalance: r.available,
        pendingBalance: r.pending,
        total: r.available + r.pending,
        ledger,
      },
      stats: {
        completionRate: pct(st.completed),
        cancellationRate: pct(st.cancelled),
        activeBookings: st.active,
        totalCompleted: st.completed,
      },
      analytics: { range, series },
      topTests: topTests.map((t) => ({ name: t._id || 'Unnamed test', count: t.count })),
      upcoming: upcoming.map((b) => ({
        id: b._id,
        patientName: b.patient?.name || 'Patient',
        scheduledDate: b.scheduledDate,
        scheduledSlot: b.scheduledSlot || null,
        status: b.status,
        bookingType: b.bookingType,
        testCount: (b.tests || []).length,
        totalAmount: b.totalAmount || 0,
      })),
    },
  });
});
