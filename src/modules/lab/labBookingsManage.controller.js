import LabBooking from './labBooking.model.js';
import Lab from './lab.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { notifyBookingChanged } from './labBooking.realtime.js';

const ACTIVE = ['pending', 'confirmed', 'sample-collected', 'processing', 'report-ready'];

const myLabId = async (userId) => {
  const lab = await Lab.findOne({ userId }).select('_id').lean();
  if (!lab) throw ApiError.notFound('Lab profile not found');
  return lab._id;
};

// ─── GET /api/v1/labs/bookings/incoming ───────────────────────────────────────
// Lab-owner-side list of bookings placed at this lab.
export const getIncomingBookings = asyncHandler(async (req, res) => {
  const labId = await myLabId(req.user._id);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const { filter, status } = req.query;

  const query = { labId };
  const now = new Date();
  if (filter === 'active') query.status = { $in: ACTIVE };
  else if (filter === 'upcoming') { query.status = { $in: ACTIVE }; query.scheduledDate = { $gte: now }; }
  else if (filter === 'completed') query.status = 'completed';
  if (status) query.status = status;

  const ascending = filter === 'upcoming';
  const skip = (page - 1) * limit;

  const [bookings, total] = await Promise.all([
    LabBooking.find(query).sort({ scheduledDate: ascending ? 1 : -1 }).skip(skip).limit(limit).lean(),
    LabBooking.countDocuments(query),
  ]);

  return sendSuccess(res, {
    message: 'Bookings fetched',
    data: { bookings, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── PATCH /api/v1/labs/bookings/:id/status ───────────────────────────────────
// Lab-owner status transitions along the fulfilment pipeline.
const TRANSITIONS = {
  confirm:  { from: ['pending'],           to: 'confirmed' },
  collect:  { from: ['confirmed'],         to: 'sample-collected' },
  process:  { from: ['sample-collected'],  to: 'processing' },
  ready:    { from: ['processing'],        to: 'report-ready' },
  complete: { from: ['report-ready', 'processing'], to: 'completed' },
  cancel:   { from: ['pending', 'confirmed', 'sample-collected', 'processing', 'report-ready'], to: 'cancelled' },
};

export const updateBookingStatus = asyncHandler(async (req, res) => {
  const labId = await myLabId(req.user._id);
  const { action, reason } = req.body;

  const rule = TRANSITIONS[action];
  if (!rule) throw ApiError.badRequest('Invalid action');

  const booking = await LabBooking.findOne({ _id: req.params.id, labId });
  if (!booking) throw ApiError.notFound('Booking not found');

  if (!rule.from.includes(booking.status)) {
    throw ApiError.badRequest(`A '${booking.status}' booking cannot move to '${rule.to}'`);
  }

  booking.status = rule.to;
  if (action === 'cancel') {
    booking.cancellation = { reason: reason || 'Cancelled by lab', cancelledAt: new Date() };
  }
  await booking.save();
  notifyBookingChanged(booking, 'status');

  return sendSuccess(res, { message: `Booking ${rule.to}`, data: { booking } });
});
