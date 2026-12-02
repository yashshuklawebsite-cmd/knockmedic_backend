import Doctor from './doctor.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { escapeRegex, buildPaginationMeta } from '../../utils/query.util.js';

const PUBLIC_FILTER = { isVerified: true, isActive: true };

const LIST_FIELDS = [
  'name', 'specialization', 'qualifications', 'experience', 'languages',
  'profilePhoto', 'about', 'clinicName', 'clinicAddress', 'fees',
  'consultationModes', 'acceptsCashOnClinic', 'averageRating', 'totalReviews', 'totalAppointments',
  'isOnline', 'acceptingAppointments', 'location',
].join(' ');

const DETAIL_EXCLUDE = '-bankDetails -razorpayAccountId -fcmToken -registrationDocument -verifiedBy -slots -__v';

const SPECIALIZATIONS_CACHE_KEY = 'doctors:specializations';
const doctorCacheKey = (id) => `doctor:${id}`;

// ─── GET /api/v1/doctors ──────────────────────────────────────────────────────
export const listDoctors = asyncHandler(async (req, res) => {
  // After Joi validation these are already the correct types (numbers/strings).
  const {
    page, limit, search, specialization, city, mode, minRating, maxFee, sort,
  } = req.query;

  const filter = { ...PUBLIC_FILTER, acceptingAppointments: true };

  // Only apply filters when the client actually sent a non-empty value.
  if (specialization) filter.specialization = specialization;
  if (city)           filter['clinicAddress.city'] = new RegExp(`^${escapeRegex(city)}`, 'i');
  if (mode)           filter[`consultationModes.${mode}`] = true;

  // Joi has already coerced these to Numbers, so $gte/$lte work correctly.
  if (minRating != null) filter.averageRating     = { $gte: Number(minRating) };
  if (maxFee    != null) filter['fees.clinic']    = { $lte: Number(maxFee) };

  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: rx }, { specialization: rx }, { clinicName: rx }];
  }

  const sortMap = {
    rating:     { averageRating: -1, totalReviews: -1 },
    experience: { experience: -1 },
    fees:       { 'fees.clinic': 1 },
    newest:     { createdAt: -1 },
  };
  const sortBy = sortMap[sort] ?? sortMap.rating;

  // Joi defaults guarantee page/limit are always Numbers here.
  const pageNum  = Number(page);
  const limitNum = Number(limit);
  const skip     = (pageNum - 1) * limitNum;

  const [doctors, total] = await Promise.all([
    Doctor.find(filter)
      .select(LIST_FIELDS)
      .sort(sortBy)
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Doctor.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Doctors fetched',
    data: {
      doctors,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

// ─── GET /api/v1/doctors/specializations ──────────────────────────────────────
export const getSpecializations = asyncHandler(async (_req, res) => {
  const cached = await cache.get(SPECIALIZATIONS_CACHE_KEY);
  if (cached) return sendSuccess(res, { data: { specializations: cached } });

  const specializations = await Doctor.aggregate([
    { $match: PUBLIC_FILTER },
    { $group: { _id: '$specialization', count: { $sum: 1 } } },
    { $project: { _id: 0, specialization: '$_id', count: 1 } },
    { $sort: { specialization: 1 } },
  ]);

  await cache.set(SPECIALIZATIONS_CACHE_KEY, specializations, 3600);
  return sendSuccess(res, { data: { specializations } });
});

// ─── GET /api/v1/doctors/nearby ───────────────────────────────────────────────
export const getNearbyDoctors = asyncHandler(async (req, res) => {
  // Joi has coerced these to Numbers already.
  const { longitude, latitude, maxDistance, specialization, page, limit } = req.query;

  const query = { ...PUBLIC_FILTER };
  if (specialization) query.specialization = specialization;

  const pageNum  = Number(page);
  const limitNum = Number(limit);
  const skip     = (pageNum - 1) * limitNum;

  const doctors = await Doctor.aggregate([
    {
      $geoNear: {
        near: {
          type: 'Point',
          coordinates: [Number(longitude), Number(latitude)],   // [lng, lat]
        },
        distanceField: 'distanceMeters',
        maxDistance:   Number(maxDistance),
        query,
        spherical: true,
      },
    },
    {
      $project: {
        bankDetails: 0, razorpayAccountId: 0, fcmToken: 0,
        registrationDocument: 0, verifiedBy: 0, slots: 0, reviews: 0, __v: 0,
      },
    },
    { $skip: skip },
    { $limit: limitNum },
  ]);

  return sendSuccess(res, {
    message: 'Nearby doctors fetched',
    data: { doctors, page: pageNum, limit: limitNum, hasNextPage: doctors.length === limitNum },
  });
});

// ─── GET /api/v1/doctors/:id ──────────────────────────────────────────────────
export const getDoctorById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const cacheKey = doctorCacheKey(id);

  const cached = await cache.get(cacheKey);
  if (cached) return sendSuccess(res, { data: { doctor: cached } });

  const doctor = await Doctor.findOne({ _id: id, ...PUBLIC_FILTER })
    .select(DETAIL_EXCLUDE)
    .lean();

  if (!doctor) throw ApiError.notFound('Doctor not found');

  if (Array.isArray(doctor.reviews)) {
    doctor.reviews = doctor.reviews
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 10)
      .map(({ patientId, ...rest }) => rest);
  }

  await cache.set(cacheKey, doctor, 300);
  return sendSuccess(res, { data: { doctor } });
});

// ─── POST /api/v1/doctors/:id/reviews ─────────────────────────────────────────
// Adds (or updates) the authenticated user's review for a doctor, recomputes the
// average rating, and invalidates the cached doctor so fresh numbers show.
export const addDoctorReview = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { rating, comment } = req.body;

  const doctor = await Doctor.findOne({ _id: id, ...PUBLIC_FILTER });
  if (!doctor) throw ApiError.notFound('Doctor not found');

  // One review per patient — update the existing one instead of stacking.
  const existing = doctor.reviews.find(
    (r) => r.patientId?.toString() === req.user._id.toString()
  );

  if (existing) {
    existing.rating    = rating;
    existing.comment   = comment ?? existing.comment;
    existing.createdAt = new Date();
  } else {
    doctor.reviews.push({
      patientId:   req.user._id,
      patientName: req.user.name,
      rating,
      comment,
    });
  }

  doctor.recalculateRating();
  await doctor.save();

  await cache.del(doctorCacheKey(id));

  const saved = existing || doctor.reviews[doctor.reviews.length - 1];
  const { patientId, ...review } = saved.toObject ? saved.toObject() : saved;

  return sendSuccess(res, {
    statusCode: existing ? 200 : 201,
    message: existing ? 'Review updated' : 'Review added',
    data: {
      averageRating: doctor.averageRating,
      totalReviews:  doctor.totalReviews,
      review,
    },
  });
});