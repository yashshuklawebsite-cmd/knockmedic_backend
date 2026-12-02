import Lab from './lab.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { cache } from '../../config/cache.js';
import { escapeRegex, buildPaginationMeta } from '../../utils/query.util.js';
import { getLabOpenStatus } from './labAvailability.controller.js';

const PUBLIC_FILTER = { isVerified: true, isActive: true };

// List view omits the (potentially large) tests catalog; detail includes it.
// `availability` is included so we can derive today's open/closed status, then
// stripped from the response (see listLabs) to keep the payload lean.
const LIST_FIELDS = [
  'name', 'type', 'accreditations', 'logo', 'phone', 'address', 'location',
  'homeCollectionAvailable', 'homeCollectionCharge', 'acceptsCashOnService', 'timings',
  'averageRating', 'totalReviews', 'availability',
].join(' ');

const DETAIL_EXCLUDE = '-verifiedBy -__v';
const CATEGORIES_CACHE_KEY = 'labs:categories';
const labCacheKey = (id) => `lab:${id}`;

// ─── GET /api/v1/labs ─────────────────────────────────────────────────────────
export const listLabs = asyncHandler(async (req, res) => {
  const { page, limit, search, city, category, homeCollection, sort } = req.query;

  const filter = { ...PUBLIC_FILTER };
  if (city)     filter['address.city'] = new RegExp(`^${escapeRegex(city)}`, 'i');
  if (category) filter['tests.category'] = category;
  if (homeCollection != null) filter.homeCollectionAvailable = homeCollection;

  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: rx }, { 'address.city': rx }, { 'tests.name': rx }];
  }

  const sortMap = {
    rating: { averageRating: -1, totalReviews: -1 },
    name:   { name: 1 },
    newest: { createdAt: -1 },
  };
  const sortBy = sortMap[sort] || sortMap.rating;
  const skip = (page - 1) * limit;

  const [labs, total] = await Promise.all([
    Lab.find(filter).select(LIST_FIELDS).sort(sortBy).skip(skip).limit(limit).lean(),
    Lab.countDocuments(filter),
  ]);

  // Attach today's open/closed status via the shared helper (single source of
  // truth). Strip the raw availability blob afterwards to keep the payload lean.
  const labsWithStatus = labs.map((lab) => {
    const { isOpenToday, todayHours } = getLabOpenStatus(lab);
    const { availability, ...rest } = lab;
    return { ...rest, isOpenToday, todayHours };
  });

  return sendSuccess(res, {
    message: 'Labs fetched',
    data: { labs: labsWithStatus, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/labs/categories ──────────────────────────────────────────────
export const getTestCategories = asyncHandler(async (_req, res) => {
  const cached = await cache.get(CATEGORIES_CACHE_KEY);
  if (cached) return sendSuccess(res, { data: { categories: cached } });

  const categories = await Lab.aggregate([
    { $match: PUBLIC_FILTER },
    { $unwind: '$tests' },
    { $group: { _id: '$tests.category', count: { $sum: 1 } } },
    { $project: { _id: 0, category: '$_id', count: 1 } },
    { $sort: { category: 1 } },
  ]);

  await cache.set(CATEGORIES_CACHE_KEY, categories, 3600);
  return sendSuccess(res, { data: { categories } });
});

// ─── GET /api/v1/labs/nearby ──────────────────────────────────────────────────
export const getNearbyLabs = asyncHandler(async (req, res) => {
  const { longitude, latitude, maxDistance, homeCollection, page, limit } = req.query;

  const query = { ...PUBLIC_FILTER };
  if (homeCollection != null) query.homeCollectionAvailable = homeCollection;

  const skip = (page - 1) * limit;

  const labs = await Lab.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: [longitude, latitude] },
        distanceField: 'distanceMeters',
        maxDistance,
        query,
        spherical: true,
      },
    },
    { $project: { tests: 0, verifiedBy: 0, __v: 0 } },
    { $skip: skip },
    { $limit: limit },
  ]);

  const labsWithStatus = labs.map((lab) => {
    const { isOpenToday, todayHours } = getLabOpenStatus(lab);
    const { availability, ...rest } = lab;
    return { ...rest, isOpenToday, todayHours };
  });

  return sendSuccess(res, {
    message: 'Nearby labs fetched',
    data: { labs: labsWithStatus, page, limit, hasNextPage: labs.length === limit },
  });
});

// ─── GET /api/v1/labs/:id ─────────────────────────────────────────────────────
export const getLabById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const cacheKey = labCacheKey(id);

  // Today's open/closed status is computed fresh on every response (never cached),
  // so it stays correct across day boundaries and availability edits. The cached
  // value holds only the raw lab document.
  const cached = await cache.get(cacheKey);
  if (cached) return sendSuccess(res, { data: { lab: { ...cached, ...getLabOpenStatus(cached) } } });

  const lab = await Lab.findOne({ _id: id, ...PUBLIC_FILTER }).select(DETAIL_EXCLUDE).lean();
  if (!lab) throw ApiError.notFound('Lab not found');

  await cache.set(cacheKey, lab, 300);
  return sendSuccess(res, { data: { lab: { ...lab, ...getLabOpenStatus(lab) } } });
});
