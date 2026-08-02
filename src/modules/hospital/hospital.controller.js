import Hospital from './hospital.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { escapeRegex, buildPaginationMeta } from '../../utils/query.util.js';

// Only verified + active hospitals are ever visible to end users.
const PUBLIC_FILTER = { isVerified: true, isActive: true };

// Lightweight projection for list/grid views.
const LIST_FIELDS = [
  'name', 'type', 'specialties', 'logo', 'phone', 'address', 'location',
  'emergencyAvailable', 'ambulanceAvailable', 'bedCount', 'facilities',
  'averageRating', 'totalReviews', 'timings',
].join(' ');

// Strip internal fields from the detail view.
const DETAIL_EXCLUDE = '-verifiedBy -__v';

const TYPES_CACHE_KEY = 'hospitals:types';
const hospitalCacheKey = (id) => `hospital:${id}`;

// ─── GET /api/v1/hospitals ────────────────────────────────────────────────────
export const listHospitals = asyncHandler(async (req, res) => {
  const { page, limit, search, type, city, specialty, emergency, minRating, sort } = req.query;

  const filter = { ...PUBLIC_FILTER };
  if (type)      filter.type = type;
  if (city)      filter['address.city'] = new RegExp(`^${escapeRegex(city)}`, 'i');
  if (specialty) filter.specialties = new RegExp(escapeRegex(specialty), 'i');
  if (emergency != null) filter.emergencyAvailable = emergency;
  if (minRating != null) filter.averageRating = { $gte: minRating };

  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: rx }, { type: rx }, { 'address.city': rx }, { specialties: rx }];
  }

  const sortMap = {
    rating: { averageRating: -1, totalReviews: -1 },
    beds:   { bedCount: -1 },
    name:   { name: 1 },
    newest: { createdAt: -1 },
  };
  const sortBy = sortMap[sort] || sortMap.rating;
  const skip = (page - 1) * limit;

  const [hospitals, total] = await Promise.all([
    Hospital.find(filter).select(LIST_FIELDS).sort(sortBy).skip(skip).limit(limit).lean(),
    Hospital.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Hospitals fetched',
    data: { hospitals, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/hospitals/types ──────────────────────────────────────────────
export const getHospitalTypes = asyncHandler(async (_req, res) => {
  const cached = await cache.get(TYPES_CACHE_KEY);
  if (cached) return sendSuccess(res, { data: { types: cached } });

  const types = await Hospital.aggregate([
    { $match: PUBLIC_FILTER },
    { $group: { _id: '$type', count: { $sum: 1 } } },
    { $project: { _id: 0, type: '$_id', count: 1 } },
    { $sort: { type: 1 } },
  ]);

  await cache.set(TYPES_CACHE_KEY, types, 3600); // 1h
  return sendSuccess(res, { data: { types } });
});

// ─── GET /api/v1/hospitals/nearby ─────────────────────────────────────────────
export const getNearbyHospitals = asyncHandler(async (req, res) => {
  const { longitude, latitude, maxDistance, type, emergency, page, limit } = req.query;

  const query = { ...PUBLIC_FILTER };
  if (type)              query.type = type;
  if (emergency != null) query.emergencyAvailable = emergency;

  const skip = (page - 1) * limit;

  const hospitals = await Hospital.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: [longitude, latitude] },
        distanceField: 'distanceMeters',
        maxDistance,
        query,
        spherical: true,
      },
    },
    { $project: { verifiedBy: 0, __v: 0 } },
    { $skip: skip },
    { $limit: limit },
  ]);

  return sendSuccess(res, {
    message: 'Nearby hospitals fetched',
    data: { hospitals, page, limit, hasNextPage: hospitals.length === limit },
  });
});

// ─── GET /api/v1/hospitals/:id ────────────────────────────────────────────────
export const getHospitalById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const cacheKey = hospitalCacheKey(id);

  const cached = await cache.get(cacheKey);
  if (cached) return sendSuccess(res, { data: { hospital: cached } });

  const hospital = await Hospital.findOne({ _id: id, ...PUBLIC_FILTER })
    .select(DETAIL_EXCLUDE)
    .lean();

  if (!hospital) throw ApiError.notFound('Hospital not found');

  await cache.set(cacheKey, hospital, 300); // 5 min
  return sendSuccess(res, { data: { hospital } });
});
