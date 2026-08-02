import { ApiError } from '../utils/apiError.js';
import logger from '../utils/logger.js';
import config from '../config/index.js';

/**
 * Global error handler — must be registered LAST in Express middleware chain
 */
export const errorHandler = (err, req, res, _next) => {
  logger.error({
    message: err.message,
    stack:   config.env === 'development' ? err.stack : undefined,
    method:  req.method,
    path:    req.path,
    requestId: req.requestId,
  });

  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      errors:  err.errors,
      ...(config.env === 'development' && { stack: err.stack }),
    });
  }

  if (err.name === 'ValidationError') {
    const errors = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    return res.status(400).json({ success: false, message: 'Validation failed', errors });
  }

  if (err.code === 11000) {
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    return res.status(409).json({
      success: false,
      message: `${field} already exists`,
      errors:  [{ field, message: `${field} must be unique` }],
    });
  }

  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({ success: false, message: 'Invalid token', errors: [] });
  }
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({ success: false, message: 'Token expired', errors: [] });
  }

  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, message: 'File too large', errors: [] });
  }

  // Cloudinary (and similar) errors carry an http_code — surface it cleanly.
  if (err.http_code) {
    return res.status(err.http_code >= 400 && err.http_code < 600 ? err.http_code : 502).json({
      success: false,
      message: `Upload service error: ${err.message}`,
      errors:  [],
    });
  }

  return res.status(500).json({
    success: false,
    message: config.env === 'production' ? 'Something went wrong' : err.message,
    errors:  [],
    ...(config.env === 'development' && { stack: err.stack }),
  });
};

export const notFoundHandler = (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.method} ${req.path} not found`,
    errors:  [],
  });
};
