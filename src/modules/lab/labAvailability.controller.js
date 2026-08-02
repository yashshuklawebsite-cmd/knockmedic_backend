import Lab from './lab.model.js';
import LabBooking from './labBooking.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { generateSlots, dayNameFromKey, todayKeyIST, addDaysKey } from '../../utils/time.util.js';

const myLab = async (userId) => {
  const lab = await Lab.findOne({ userId });
  if (!lab) throw ApiError.notFound('Lab profile not found');
  return lab;
};

// Resolve a date against a lab's availability config. Returns whether the lab is
// open that day and the generated slot labels. Shared by the patient slots
// endpoint AND booking-time validation so both agree exactly.
export const availabilityForDate = (lab, dateKey) => {
  const av = lab.availability || {};
  const today = todayKeyIST();
  if (dateKey < today) return { open: false, reason: 'This date is in the past.', labels: [] };

  const advance = av.advanceBookingDays ?? 7;
  if (dateKey > addDaysKey(today, advance)) {
    return { open: false, reason: `Bookings open up to ${advance} days ahead.`, labels: [] };
  }
  const blocked = (av.blockedDates || []).find((b) => b.date === dateKey);
  if (blocked) return { open: false, blocked: true, reason: blocked.reason ? `Closed — ${blocked.reason}` : 'Closed on this date.', labels: [] };

  const dayName = dayNameFromKey(dateKey);
  const day = (av.weeklySchedule || []).find((d) => d.day === dayName);
  if (!day || !day.isOpen) return { open: false, reason: `Closed on ${dayName}s.`, labels: [] };

  return { open: true, labels: generateSlots(day.openTime, day.closeTime, av.slotDurationMinutes ?? 60), day };
};

// Today's open/closed status + hours for a lab, derived from its availability
// schedule (day-level, IST). SINGLE SOURCE OF TRUTH for every OPEN/CLOSED badge
// and "today's hours" line across the app (lab list, nearby, detail). Returns:
//   isOpenToday:  true | false | null   (null = lab has no schedule configured)
//   todayHours:   { open, close } | null
//   closedReason: string | null         (why it's closed today, if false)
export const getLabOpenStatus = (lab) => {
  const av = lab?.availability;
  const hasSchedule = Array.isArray(av?.weeklySchedule) && av.weeklySchedule.length > 0;
  if (!hasSchedule) return { isOpenToday: null, todayHours: null, closedReason: null };

  const ctx = availabilityForDate(lab, todayKeyIST());
  if (!ctx.open) return { isOpenToday: false, todayHours: null, closedReason: ctx.reason || 'Closed today' };

  return {
    isOpenToday: true,
    todayHours: ctx.day ? { open: ctx.day.openTime, close: ctx.day.closeTime } : null,
    closedReason: null,
  };
};

// Count non-cancelled bookings per slot for a lab on a calendar date.
export const slotBookingCounts = async (labId, dateKey) => {
  const dayStart = new Date(`${dateKey}T00:00:00.000Z`);
  const dayEnd = new Date(`${dateKey}T23:59:59.999Z`);
  const bookings = await LabBooking.find({
    labId, scheduledDate: { $gte: dayStart, $lte: dayEnd }, status: { $nin: ['cancelled'] },
  }).select('scheduledSlot').lean();
  const counts = {};
  bookings.forEach((b) => { if (b.scheduledSlot) counts[b.scheduledSlot] = (counts[b.scheduledSlot] || 0) + 1; });
  return counts;
};

// ── Lab owner ────────────────────────────────────────────────────────────────
// GET /api/v1/labs/availability
export const getLabAvailability = asyncHandler(async (req, res) => {
  const lab = await myLab(req.user._id);
  return sendSuccess(res, { data: { availability: lab.availability } });
});

// PUT /api/v1/labs/availability
export const updateLabAvailability = asyncHandler(async (req, res) => {
  const lab = await myLab(req.user._id);
  lab.availability = req.body;
  await lab.save();
  return sendSuccess(res, { message: 'Availability saved', data: { availability: lab.availability } });
});

// ── Patient-facing ───────────────────────────────────────────────────────────
// GET /api/v1/labs/:labId/available-slots?date=YYYY-MM-DD
export const getAvailableSlots = asyncHandler(async (req, res) => {
  const { date } = req.query;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw ApiError.badRequest('A valid date (YYYY-MM-DD) is required');

  const lab = await Lab.findOne({ _id: req.params.labId, isActive: true, isVerified: true }).lean();
  if (!lab) throw ApiError.notFound('Lab not found or unavailable');

  const advance = lab.availability?.advanceBookingDays ?? 7;
  const ctx = availabilityForDate(lab, date);
  if (!ctx.open) {
    return sendSuccess(res, { data: { date, open: false, reason: ctx.reason, slots: [], advanceBookingDays: advance } });
  }

  const counts = await slotBookingCounts(lab._id, date);
  const max = lab.availability?.maxBookingsPerSlot ?? 5;
  const slots = ctx.labels.map((slot) => {
    const used = counts[slot] || 0;
    return { slot, available: used < max, remaining: Math.max(0, max - used) };
  });
  return sendSuccess(res, { data: { date, open: true, slots, advanceBookingDays: advance } });
});
