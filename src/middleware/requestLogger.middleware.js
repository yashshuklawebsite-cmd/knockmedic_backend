import { randomUUID } from 'crypto';
import logger from '../utils/logger.js';

/**
 * Attaches a unique requestId to each request for tracing across logs.
 * Logs request start and completion with timing.
 */
export const requestLogger = (req, res, next) => {
  req.requestId = randomUUID();
  req.startTime = Date.now();

  // Attach to response headers so clients can correlate
  res.setHeader('X-Request-ID', req.requestId);

  res.on('finish', () => {
    const duration = Date.now() - req.startTime;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'debug';

    logger[level]({
      requestId:  req.requestId,
      method:     req.method,
      path:       req.path,
      statusCode: res.statusCode,
      duration:   `${duration}ms`,
      ip:         req.ip,
      userAgent:  req.get('User-Agent'),
    });
  });

  next();
};
