import { emitToRequest, emitToUser } from '../../config/socket.js';
import AmbulanceRequest from './ambulanceRequest.model.js';
import AmbulanceProvider from './ambulanceProvider.model.js';
import { haversineMeters, lerpCoord } from '../../utils/geo.util.js';
import logger from '../../utils/logger.js';

const TICK_MS  = 2000;   // emit a position update every 2s
const SPEED_MPS = 12;    // ~43 km/h simulated ambulance speed

// requestId(string) -> interval handle
const active = new Map();

/**
 * Simulates an ambulance driving from `from` to `to`, emitting its live
 * position to everyone in the request's socket room until it arrives.
 */
export const startTracking = ({ requestId, from, to }) => {
  const id = String(requestId);
  stopTracking(id);

  // If start is 0,0 or missing, offset slightly (~1.5km) from destination
  let start = from;
  if (!start || (start[0] === 0 && start[1] === 0)) {
    start = [to[0] + 0.012, to[1] + 0.010];
  }

  const total = haversineMeters(start, to) || 1500;
  let traveled = 0;

  const timer = setInterval(async () => {
    traveled += SPEED_MPS * (TICK_MS / 1000);
    const f = Math.min(traveled / total, 1);
    const coordinates = lerpCoord(start, to, f);
    const remaining = Math.max(total - traveled, 0);

    if (f >= 1) {
      clearInterval(timer);
      active.delete(id);

      const arrivedPayload = {
        requestId: id,
        coordinates: to,
        distanceMeters: 0,
        distanceRemaining: 0,
        etaSeconds: 0,
        status: 'arrived',
      };

      emitToRequest(id, 'ambulance:location', arrivedPayload);
      emitToRequest(id, 'sos:location-update', arrivedPayload);
      emitToRequest(id, 'ambulance:arrived', { requestId: id });
      emitToRequest(id, 'sos:status_update', { status: 'arrived', requestId: id });

      try {
        await AmbulanceRequest.findByIdAndUpdate(id, { status: 'arrived' });
      } catch (e) {
        logger.warn(`Tracker: failed to mark arrived for ${id}: ${e.message}`);
      }
      return;
    }

    const payload = {
      requestId: id,
      coordinates,
      distanceMeters: Math.round(remaining),
      distanceRemaining: Math.round(remaining),
      etaSeconds: Math.max(10, Math.round(remaining / SPEED_MPS)),
      status: 'en-route',
    };

    emitToRequest(id, 'ambulance:location', payload);
    emitToRequest(id, 'sos:location-update', payload);
  }, TICK_MS);

  active.set(id, timer);
  logger.info(`Tracker: started for request ${id} (${Math.round(total)}m)`);
};

/**
 * Handle manual driver GPS coordinate updates
 */
export const updateAmbulanceLocation = async ({ requestId, coordinates, destination }) => {
  const id = String(requestId);
  const remaining = destination ? haversineMeters(coordinates, destination) : 0;
  const etaSeconds = Math.max(10, Math.round(remaining / SPEED_MPS));

  const payload = {
    requestId: id,
    coordinates,
    distanceMeters: Math.round(remaining),
    distanceRemaining: Math.round(remaining),
    etaSeconds,
    status: 'en-route',
  };

  emitToRequest(id, 'ambulance:location', payload);
  emitToRequest(id, 'sos:location-update', payload);
  return payload;
};

export const stopTracking = (requestId) => {
  const id = String(requestId);
  const timer = active.get(id);
  if (timer) {
    clearInterval(timer);
    active.delete(id);
  }
};

export const isTracking = (requestId) => active.has(String(requestId));

