import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { getRedisClient, cache } from '../config/cache.js';
import config from '../config/index.js';

// Limits are much looser in development so local testing (hot reloads, React
// StrictMode double-effects, dashboard polling, socket handshakes) doesn't trip
// the limiter. Production keeps the tight, brute-force-resistant values.
const dev = !config.isProd;

const makeOptions = (windowMs, max, message) => ({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { success: false, message, errors: [] },
  handler: (_req, res, _next, options) => {
    res.status(429).json(options.message);
  },
  // Skip rate limiting for localhost in development.
  skip: (req) => dev && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip),
  // Use Redis if available, fall back to in-memory.
  store: cache.isHealthy()
    ? new RedisStore({ sendCommand: (...args) => getRedisClient().call(...args) })
    : undefined,
});

/** Applied to ALL routes — broad protection */
export const globalRateLimiter = rateLimit(
  makeOptions(15 * 60 * 1000, dev ? 5000 : 300, 'Too many requests. Please slow down.')
);

/** Tight limit for auth endpoints — prevents brute force / OTP spam */
export const authRateLimiter = rateLimit(
  makeOptions(15 * 60 * 1000, dev ? 500 : 20, 'Too many authentication attempts. Try again in 15 minutes.')
);

/** File upload limiter */
export const uploadRateLimiter = rateLimit(
  makeOptions(60 * 60 * 1000, dev ? 300 : 30, 'Upload limit reached. Try again in an hour.')
);

/** Search limiter */
export const searchRateLimiter = rateLimit(
  makeOptions(60 * 1000, dev ? 300 : 30, 'Search rate limit exceeded.')
);

/** Strict Admin Login Limiter — 5 attempts per 15 minutes to prevent brute-forcing */
export const adminLoginRateLimiter = rateLimit(
  makeOptions(15 * 60 * 1000, dev ? 100 : 5, 'Too many admin login attempts. Account temporarily locked for 15 minutes.')
);

/** Push Notification Broadcast Limiter — 10 broadcasts per hour */
export const adminNotificationRateLimiter = rateLimit(
  makeOptions(60 * 60 * 1000, dev ? 200 : 10, 'Push notification broadcast rate limit exceeded. Try again in an hour.')
);
