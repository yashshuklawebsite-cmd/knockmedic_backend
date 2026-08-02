import Redis from 'ioredis';
import config from './index.js';
import logger from '../utils/logger.js';

/**
 * Redis connection + safe cache helpers (ioredis driver).
 *
 * Design goal: caching is an OPTIMIZATION, never a hard dependency. If Redis is
 * unavailable the app must keep serving requests — every helper degrades to a
 * no-op instead of throwing.
 */

let client = null;
let isConnected = false;

export const connectRedis = async () => {
  try {
    client = new Redis(config.redis.url, {
      lazyConnect: true,            // don't connect until we call .connect()
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,    // fail fast instead of buffering when down
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)),
    });

    client.on('ready', () => { isConnected = true;  logger.info('[Redis] connected'); });
    client.on('end',   () => { isConnected = false; logger.warn('[Redis] disconnected'); });
    client.on('error', (err) => {
      isConnected = false;
      logger.warn(`[Redis] error: ${err.message}`);
    });

    await client.connect();
  } catch (err) {
    isConnected = false;
    logger.warn(`[Redis] unavailable: ${err.message}. Caching disabled.`);
  }
};

// Safe wrappers — never throw, always degrade gracefully when Redis is down
export const cache = {
  get: async (key) => {
    if (!isConnected) return null;
    try {
      const val = await client.get(key);
      return val ? JSON.parse(val) : null;
    } catch { return null; }
  },

  set: async (key, value, ttlSeconds = 300) => {
    if (!isConnected) return;
    try {
      await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch { /* silent */ }
  },

  del: async (...keys) => {
    if (!isConnected || keys.length === 0) return;
    try {
      await client.del(keys);
    } catch { /* silent */ }
  },

  isHealthy: () => isConnected,
};

export const getRedisClient = () => client;
