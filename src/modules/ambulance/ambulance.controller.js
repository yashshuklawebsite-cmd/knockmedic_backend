import AmbulanceProvider from './ambulanceProvider.model.js';
import AmbulanceRequest from './ambulanceRequest.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { startTracking, stopTracking } from './ambulanceTracker.js';
import { notify } from '../notification/notification.service.js';

const SPEED_MPS = 12;
const CANCELLABLE = ['searching', 'assigned', 'en-route'];

// ─── GET /api/v1/ambulance/nearby ─────────────────────────────────────────────
export const getNearbyProviders = asyncHandler(async (req, res) => {
  const { longitude, latitude, maxDistance, type, limit } = req.query;

  const query = { isAvailable: true, isActive: true };
  if (type) query.type = type;

  const providers = await AmbulanceProvider.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: [longitude, latitude] },
        distanceField: 'distanceMeters',
        maxDistance,
        query,
        spherical: true,
      },
    },
    { $project: { registrationNumber: 0, __v: 0 } },
    { $limit: limit },
  ]);

  return sendSuccess(res, { message: 'Nearby ambulances fetched', data: { providers } });
});

// ─── POST /api/v1/ambulance/request ───────────────────────────────────────────
// Uses the caller's current location to dispatch the nearest available ambulance,
// then starts a live Socket.io feed of the ambulance moving toward the pickup.
export const requestAmbulance = asyncHandler(async (req, res) => {
  const { pickup, drop, type, emergencyType, patient } = req.body;
  const pickupCoords = [pickup.longitude, pickup.latitude];

  // 1. Find the nearest available ambulance to the user
  const match = { isAvailable: true, isActive: true };
  if (type) match.type = type;

  const [provider] = await AmbulanceProvider.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: pickupCoords },
        distanceField: 'distanceMeters',
        maxDistance: 50000,
        query: match,
        spherical: true,
      },
    },
    { $limit: 1 },
  ]);

  if (!provider) throw ApiError.notFound('No ambulances available near you right now');

  // 2. Estimate fare + ETA from the dispatch distance
  const distanceKm = (provider.distanceMeters || 0) / 1000;
  const estimatedFare = Math.round((provider.baseFare || 0) + (provider.perKmRate || 0) * distanceKm);
  const estimatedArrivalSeconds = Math.round((provider.distanceMeters || 0) / SPEED_MPS);

  // 3. Create the request (status en-route = ambulance dispatched)
  const request = await AmbulanceRequest.create({
    userId:        req.user._id,
    providerId:    provider._id,
    providerName:  provider.name,
    vehicleNumber: provider.vehicleNumber,
    providerType:  provider.type,
    driverName:    provider.driverName,
    driverPhone:   provider.driverPhone,
    pickup: { type: 'Point', coordinates: pickupCoords, address: pickup.address },
    drop:   drop ? { type: 'Point', coordinates: [drop.longitude, drop.latitude], address: drop.address } : undefined,
    emergencyType,
    patient,
    status: 'en-route',
    estimatedFare,
    estimatedArrivalSeconds,
  });

  // 4. Mark the ambulance busy
  await AmbulanceProvider.findByIdAndUpdate(provider._id, { isAvailable: false });

  // 5. Begin live tracking: drive from the ambulance's location to the pickup
  startTracking({
    requestId: request._id.toString(),
    from: provider.location.coordinates,
    to: pickupCoords,
  });

  notify({
    userId: req.user._id,
    title: 'Ambulance dispatched 🚑',
    body: `${provider.driverName} (${provider.vehicleNumber}) is on the way. ETA ~${Math.ceil(estimatedArrivalSeconds / 60)} min.`,
    type: 'ambulance',
    data: { screen: 'AmbulanceTracking', requestId: request._id.toString() },
    relatedId: request._id,
    relatedModel: 'AmbulanceRequest',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Ambulance dispatched',
    data: {
      request,
      tracking: { socketEvent: 'ambulance:track', requestId: request._id.toString() },
    },
  });
});

// ─── GET /api/v1/ambulance/requests ───────────────────────────────────────────
export const getMyRequests = asyncHandler(async (req, res) => {
  const { page, limit, status } = req.query;
  const filter = { userId: req.user._id };
  if (status) filter.status = status;

  const skip = (page - 1) * limit;
  const [requests, total] = await Promise.all([
    AmbulanceRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AmbulanceRequest.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Ambulance requests fetched',
    data: { requests, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/ambulance/requests/:id ───────────────────────────────────────
export const getRequestById = asyncHandler(async (req, res) => {
  const request = await AmbulanceRequest.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!request) throw ApiError.notFound('Request not found');
  return sendSuccess(res, { data: { request } });
});

// ─── PATCH /api/v1/ambulance/requests/:id/cancel ──────────────────────────────
export const cancelRequest = asyncHandler(async (req, res) => {
  const request = await AmbulanceRequest.findOne({ _id: req.params.id, userId: req.user._id });
  if (!request) throw ApiError.notFound('Request not found');

  if (request.status === 'cancelled') throw ApiError.badRequest('Request is already cancelled');
  if (!CANCELLABLE.includes(request.status)) {
    throw ApiError.badRequest(`A request that is '${request.status}' can no longer be cancelled`);
  }

  // Stop the live feed and free the ambulance back into the pool
  stopTracking(request._id.toString());
  request.status = 'cancelled';
  request.cancellation = { reason: req.body?.reason || 'Cancelled by user', cancelledAt: new Date() };
  await request.save();

  if (request.providerId) {
    await AmbulanceProvider.findByIdAndUpdate(request.providerId, { isAvailable: true });
  }

  return sendSuccess(res, { message: 'Request cancelled', data: { request } });
});
