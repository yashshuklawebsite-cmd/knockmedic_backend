import { emitToRequest } from '../../config/socket.js';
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

  const total = haversineMeters(from, to) || 1;
  let traveled = 0;

  const timer = setInterval(async () => {
    traveled += SPEED_MPS * (TICK_MS / 1000);
    const f = Math.min(traveled / total, 1);
    const coordinates = lerpCoord(from, to, f);
    const remaining = Math.max(total - traveled, 0);

    if (f >= 1) {
      clearInterval(timer);
      active.delete(id);
      emitToRequest(id, 'ambulance:location', { coordinates: to, distanceMeters: 0, etaSeconds: 0, status: 'arrived' });
      emitToRequest(id, 'ambulance:arrived', { requestId: id });
      try {
        await AmbulanceRequest.findByIdAndUpdate(id, { status: 'arrived' });
      } catch (e) {
        logger.warn(`Tracker: failed to mark arrived for ${id}: ${e.message}`);
      }
      return;
    }

    emitToRequest(id, 'ambulance:location', {
      coordinates,
      distanceMeters: Math.round(remaining),
      etaSeconds: Math.round(remaining / SPEED_MPS),
      status: 'en-route',
    });
  }, TICK_MS);

  active.set(id, timer);
  logger.info(`Tracker: started for request ${id} (${Math.round(total)}m)`);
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
