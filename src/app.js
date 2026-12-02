import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';

import config, { isDevOrigin } from './config/index.js';
import { globalRateLimiter } from './middleware/rateLimiter.middleware.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { requestLogger } from './middleware/requestLogger.middleware.js';
import { sanitizeRequest } from './middleware/sanitize.middleware.js';
import logger from './utils/logger.js';

// Route index
import apiRoutes from './routes/index.js';

const app = express();

// ─── Security Headers ────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: config.env === 'production',
  crossOriginEmbedderPolicy: config.env === 'production',
}));

// ─── CORS ────────────────────────────────────────────────────────────────────
app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests with no origin header (e.g. mobile apps, curl, Postman)
    if (!origin) return callback(null, true);

    // In non-production, allow any localhost/127.0.0.1 development port
    if (config.env !== 'production' && isDevOrigin(origin)) {
      return callback(null, true);
    }

    if (config.allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    logger.warn(`CORS rejected request from origin: ${origin}`);
    return callback(new Error(`CORS policy blocked access from origin: ${origin}`), false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
  exposedHeaders: ['Content-Range', 'X-Total-Count'],
  credentials: true,
  optionsSuccessStatus: 200,
}));

// ─── Body & Cookie Parsing ───────────────────────────────────────────────────
app.use(express.json({
  limit: '1mb',
  verify: (req, _res, buf) => {
    if (buf?.length) req.rawBody = buf.toString('utf8');
  },
}));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// ─── NoSQL Injection Sanitization (Express 5 compatible, in-place) ───────────
app.use(sanitizeRequest);

// ─── Compression ─────────────────────────────────────────────────────────────
app.use(compression());

// ─── HTTP Request Logging ─────────────────────────────────────────────────────
if (config.env === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined', {
    stream: { write: (msg) => logger.http(msg.trim()) },
    skip: (req) => req.url === '/health',
  }));
}

// ─── Request Context Logger (request ID, timing) ──────────────────────────────
app.use(requestLogger);

// ─── Global Rate Limiter ──────────────────────────────────────────────────────
app.use(globalRateLimiter);

// ─── Health Check (no auth, no rate limit overhead) ───────────────────────────
app.get('/health', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'KnockMedic API is healthy',
    environment: config.env,
    timestamp: new Date().toISOString(),
  });
});
app.get('/', (_req, res) => {
  res.status(200).json({ success: true, message: 'KnockMedic API' });
});
// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/v1', apiRoutes);

// ─── 404 & Error Handling ─────────────────────────────────────────────────────
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
