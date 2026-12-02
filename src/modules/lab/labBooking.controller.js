import Lab from './lab.model.js';
import LabBooking from './labBooking.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { notify } from '../notification/notification.service.js';
import { notifyBookingChanged } from './labBooking.realtime.js';
import { availabilityForDate, slotBookingCounts } from './labAvailability.controller.js';

// Statuses a user is allowed to cancel from.
const CANCELLABLE = ['pending', 'confirmed'];

// Effective price of a test = discountedPrice when present, else price.
const effectivePrice = (t) =>
  (t.discountedPrice != null && t.discountedPrice >= 0) ? t.discountedPrice : t.price;

// ─── POST /api/v1/labs/bookings ───────────────────────────────────────────────
export const createBooking = asyncHandler(async (req, res) => {
  const { labId, testIds, bookingType, paymentMethod = 'online', scheduledDate, scheduledSlot, collectionAddress, patient } = req.body;
  // (availabilityForDate + slotBookingCounts imported below)

  // 1. Lab must exist and be available
  const lab = await Lab.findOne({ _id: labId, isVerified: true, isActive: true });
  if (!lab) throw ApiError.notFound('Lab not found or unavailable');

  // 2. Scheduled date cannot be in the past (compare by calendar day)
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (new Date(scheduledDate) < today) {
    throw ApiError.badRequest('Scheduled date cannot be in the past');
  }

  // 3. Home collection must be supported by the lab
  if (bookingType === 'home-collection' && !lab.homeCollectionAvailable) {
    throw ApiError.badRequest('This lab does not offer home sample collection');
  }

  // 3b. Server-side validation for Cash on Service
  if (paymentMethod === 'cash_on_service') {
    if (!lab.acceptsCashOnService) {
      throw ApiError.badRequest('This lab does not accept Cash on Sample Collection payments');
    }
  }

  // 3c. Validate the requested slot against the lab's availability (operating
  //     hours, blocked dates, advance window, and per-slot capacity) — server
  //     side, so a tampered/racing client can't book an invalid or full slot.
  const dateKey = String(scheduledDate).slice(0, 10);
  const ctx = availabilityForDate(lab, dateKey);
  if (!ctx.open) throw ApiError.badRequest(ctx.reason || 'This date is not available for booking.');
  if (!scheduledSlot || !ctx.labels.includes(scheduledSlot)) {
    throw ApiError.badRequest('Selected time slot is not available.');
  }
  const counts = await slotBookingCounts(lab._id, dateKey);
  if ((counts[scheduledSlot] || 0) >= (lab.availability?.maxBookingsPerSlot ?? 5)) {
    throw ApiError.conflict('This time slot is fully booked. Please pick another.');
  }

  // 4. Resolve & validate every selected test against the lab's catalog
  const wanted = new Set(testIds.map(String));
  const selected = lab.tests.filter((t) => wanted.has(String(t._id)));

  if (selected.length !== wanted.size) {
    throw ApiError.badRequest('One or more selected tests are not offered by this lab');
  }

  // 5. Build snapshots + compute amounts on the server (never trust client totals)
  const testSnapshots = selected.map((t) => ({
    testId:   t._id,
    name:     t.name,
    category: t.category,
    price:    effectivePrice(t),
  }));

  const testsAmount = testSnapshots.reduce((sum, t) => sum + t.price, 0);

  // Home-collection fee: applied ONCE per booking as the HIGHEST homeCollectionFee
  // among the selected tests (a phlebotomist visit fee, not per-test). Recomputed
  // here from the lab's current catalog — never trust a client-supplied amount.
  // Falls back to the legacy lab-level charge only if no test defines a fee.
  const homeCollectionCharge = bookingType === 'home-collection'
    ? (Math.max(0, ...selected.map((t) => Number(t.homeCollectionFee) || 0)) || (lab.homeCollectionCharge || 0))
    : 0;
  const totalAmount = testsAmount + homeCollectionCharge;

  const isCashOnService = paymentMethod === 'cash_on_service';

  // 6. Persist
  const booking = await LabBooking.create({
    userId:  req.user._id,
    labId:   lab._id,
    labName: lab.name,
    tests:   testSnapshots,
    bookingType,
    paymentMethod,
    scheduledDate,
    scheduledSlot,
    collectionAddress: bookingType === 'home-collection' ? collectionAddress : undefined,
    patient,
    testsAmount,
    homeCollectionCharge,
    totalAmount,
    status: isCashOnService ? 'confirmed' : 'pending',
    paymentStatus: isCashOnService ? 'pending_cash' : 'pending',
  });

  notify({
    userId: req.user._id,
    title: isCashOnService ? 'Lab test booked (Cash on Collection)' : 'Lab test booked',
    body: isCashOnService
      ? `Your booking at ${lab.name} for ${testSnapshots.length} test(s) is confirmed. Please pay ₹${totalAmount} in cash at sample collection.`
      : `Your booking at ${lab.name} for ${testSnapshots.length} test(s) is confirmed. Total ₹${totalAmount}.`,
    type: 'lab',
    data: { screen: 'LabTestScreen', bookingId: String(booking._id) },
    relatedId: booking._id,
    relatedModel: 'LabBooking',
  });

  notifyBookingChanged(booking, isCashOnService ? 'confirmed' : 'created');

  return sendSuccess(res, {
    statusCode: 201,
    message: isCashOnService
      ? 'Lab test booked — pay in cash at sample collection'
      : 'Lab test booked successfully',
    data: { booking, paymentMethod },
  });
});

// ─── GET /api/v1/labs/bookings ────────────────────────────────────────────────
export const getMyBookings = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.query;

  const filter = { userId: req.user._id };
  if (status) filter.status = status;

  const skip = (page - 1) * limit;

  const [bookings, total] = await Promise.all([
    LabBooking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    LabBooking.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Booking history fetched',
    data: { bookings, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/labs/bookings/:id ────────────────────────────────────────────
export const getBookingById = asyncHandler(async (req, res) => {
  const booking = await LabBooking.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!booking) throw ApiError.notFound('Booking not found');
  return sendSuccess(res, { data: { booking } });
});

// ─── PATCH /api/v1/labs/bookings/:id/cancel ───────────────────────────────────
export const cancelBooking = asyncHandler(async (req, res) => {
  const booking = await LabBooking.findOne({ _id: req.params.id, userId: req.user._id });
  if (!booking) throw ApiError.notFound('Booking not found');

  if (booking.status === 'cancelled') throw ApiError.badRequest('Booking is already cancelled');
  if (!CANCELLABLE.includes(booking.status)) {
    throw ApiError.badRequest(`A booking that is '${booking.status}' can no longer be cancelled`);
  }

  booking.status = 'cancelled';
  booking.cancellation = { reason: req.body?.reason || 'Cancelled by user', cancelledAt: new Date() };
  if (booking.paymentStatus === 'paid') booking.paymentStatus = 'refunded';
  await booking.save();

  notifyBookingChanged(booking, 'cancelled', { title: 'Booking cancelled', body: 'A patient cancelled their booking.' });

  return sendSuccess(res, { message: 'Booking cancelled', data: { booking } });
});
