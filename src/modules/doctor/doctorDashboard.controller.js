import Doctor from './doctor.model.js';
import Appointment from '../appointment/appointment.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

const dayKey = (d) => new Date(d).toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const startOfWeek = () => {
  const d = startOfToday();
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return d;
};
const startOfMonth = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); };

// 'HH:MM' -> minutes since midnight
const toMinutes = (hhmm) => {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
};

// ─── GET /api/v1/doctors/dashboard?range=7|30|90 ──────────────────────────────
export const getDoctorDashboard = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id });
  if (!doctor) throw ApiError.notFound('Doctor profile not found');

  const doctorId = doctor._id;
  const now = new Date();
  const range = [7, 30, 90].includes(Number(req.query.range)) ? Number(req.query.range) : 30;
  const rangeStart = startOfToday();
  rangeStart.setDate(rangeStart.getDate() - (range - 1));

  const [earningsAgg, statsAgg, apptsRange, upcoming, emergency, ledgerSrc] = await Promise.all([
    // Earnings (paid appointments only) + vault split.
    Appointment.aggregate([
      { $match: { doctorId, paymentStatus: 'paid' } },
      {
        $group: {
          _id: null,
          today:     { $sum: { $cond: [{ $gte: ['$scheduledAt', startOfToday()] }, '$fee', 0] } },
          week:      { $sum: { $cond: [{ $gte: ['$scheduledAt', startOfWeek()] }, '$fee', 0] } },
          month:     { $sum: { $cond: [{ $gte: ['$scheduledAt', startOfMonth()] }, '$fee', 0] } },
          available: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, '$fee', 0] } },
          pending:   { $sum: { $cond: [{ $in: ['$status', ['booked', 'confirmed']] }, '$fee', 0] } },
        },
      },
    ]),
    // Terminal-status counts for quick stats.
    Appointment.aggregate([
      { $match: { doctorId } },
      {
        $group: {
          _id: null,
          completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          noShow:    { $sum: { $cond: [{ $eq: ['$status', 'no-show'] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
        },
      },
    ]),
    // Appointments within the analytics range (for the time series + avg duration).
    Appointment.find({ doctorId, scheduledAt: { $gte: rangeStart } })
      .select('scheduledAt status userId startTime endTime')
      .lean(),
    // Next 3 upcoming.
    Appointment.find({ doctorId, status: { $in: ['booked', 'confirmed', 'arrived', 'in-consultation'] }, scheduledAt: { $gte: now } })
      .sort({ scheduledAt: 1 })
      .limit(3)
      .populate('hospitalId', 'name address.city')
      .select('scheduledAt startTime endTime consultationMode status reason patient source hospitalId')
      .lean(),
    // Nearest pending emergency (surfaced distinctly).
    Appointment.findOne({
      doctorId,
      consultationMode: 'emergency',
      status: { $in: ['pending_payment', 'booked', 'confirmed'] },
      scheduledAt: { $gte: startOfToday() },
    })
      .sort({ scheduledAt: 1 })
      .select('scheduledAt startTime status patient reason')
      .lean(),
    // Recent paid appointments -> ledger preview.
    Appointment.find({ doctorId, paymentStatus: 'paid' })
      .sort({ updatedAt: -1 })
      .limit(5)
      .select('fee status scheduledAt patient')
      .lean(),
  ]);

  const e = earningsAgg[0] || { today: 0, week: 0, month: 0, available: 0, pending: 0 };
  const s = statsAgg[0] || { completed: 0, noShow: 0, cancelled: 0 };
  const resolved = s.completed + s.noShow + s.cancelled;
  const pct = (n) => (resolved ? Math.round((n / resolved) * 1000) / 10 : 0);

  // Average consult time (proxy: booked slot length of completed appts in range).
  let durSum = 0;
  let durCount = 0;
  for (const a of apptsRange) {
    if (a.status !== 'completed') continue;
    const st = toMinutes(a.startTime);
    const en = toMinutes(a.endTime);
    if (st != null && en != null && en > st) { durSum += en - st; durCount += 1; }
  }
  const avgConsultMinutes = durCount ? Math.round(durSum / durCount) : 0;

  // Time series: completed + distinct patients per day across the range.
  const buckets = new Map();
  for (let i = 0; i < range; i++) {
    const d = new Date(rangeStart);
    d.setDate(rangeStart.getDate() + i);
    buckets.set(dayKey(d), { date: dayKey(d), completed: 0, patients: new Set() });
  }
  for (const a of apptsRange) {
    const k = dayKey(a.scheduledAt);
    const b = buckets.get(k);
    if (!b) continue;
    if (a.status === 'completed') b.completed += 1;
    if (a.userId) b.patients.add(String(a.userId));
  }
  // Rating trend: cumulative average of reviews up to each day.
  const reviews = (doctor.reviews || [])
    .map((r) => ({ at: new Date(r.createdAt), rating: r.rating }))
    .sort((a, b) => a.at - b.at);
  const series = Array.from(buckets.values()).map((b) => {
    const dayEnd = new Date(b.date);
    dayEnd.setHours(23, 59, 59, 999);
    const upto = reviews.filter((r) => r.at <= dayEnd);
    const rating = upto.length
      ? Math.round((upto.reduce((acc, r) => acc + r.rating, 0) / upto.length) * 10) / 10
      : null;
    return { date: b.date, completed: b.completed, patients: b.patients.size, rating };
  });

  const ledger = ledgerSrc.map((a) => ({
    id: a._id,
    type: 'credit',
    amount: a.fee || 0,
    description: `Consultation — ${a.patient?.name || 'Patient'}`,
    status: a.status === 'completed' ? 'available' : 'pending',
    createdAt: a.scheduledAt,
  }));

  // Persist a reconciled vault snapshot (source of truth field for later phases).
  doctor.vault = {
    availableBalance: e.available,
    pendingBalance: e.pending,
    currency: 'INR',
    ledger,
  };
  await doctor.save();

  return sendSuccess(res, {
    data: {
      currency: 'INR',
      doctor: { name: doctor.name, specialization: doctor.specialization },
      earnings: { today: e.today, week: e.week, month: e.month },
      vault: {
        availableBalance: e.available,
        pendingBalance: e.pending,
        total: e.available + e.pending,
        ledger,
      },
      stats: {
        completionRate: pct(s.completed),
        noShowRate: pct(s.noShow),
        avgConsultMinutes,
        totalCompleted: s.completed,
      },
      analytics: { range, series },
      upcoming: upcoming.map((a) => ({
        id: a._id,
        patientName: a.patient?.name || 'Patient',
        scheduledAt: a.scheduledAt,
        startTime: a.startTime,
        consultationMode: a.consultationMode,
        status: a.status,
        source: a.source,
        hospitalName: a.hospitalId?.name || null,
        reason: a.reason || null,
      })),
      emergencyAlert: emergency
        ? {
            id: emergency._id,
            patientName: emergency.patient?.name || 'Patient',
            scheduledAt: emergency.scheduledAt,
            startTime: emergency.startTime,
            reason: emergency.reason || null,
          }
        : null,
    },
  });
});
