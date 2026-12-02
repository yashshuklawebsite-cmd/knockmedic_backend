import dotenv from 'dotenv';

dotenv.config();

const env = process.env.NODE_ENV || 'development';
const isProd = env === 'production';

const required = (key) => {
  const val = process.env[key];
  if (!val && isProd) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return val;
};

const isDevOrigin = (origin) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

const parseAllowedOrigins = (envVal, isProduction) => {
  const envOrigins = envVal
    ? envVal.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
    : [];

  const defaultProdOrigins = [
    'https://knockmedic.com',
    'https://www.knockmedic.com',
    'https://partner.knockmedic.com',
    'https://partners.knockmedic.com',
    'https://hospital.knockmedic.com',
    'https://hospitals.knockmedic.com',
    'https://frontdesk.knockmedic.com',
    'https://front-desk.knockmedic.com',
    'https://admin.knockmedic.com',
    'https://knockmedic.in',
    'https://www.knockmedic.in',
    'https://partner.knockmedic.in',
    'https://partners.knockmedic.in',
    'https://hospital.knockmedic.in',
    'https://hospitals.knockmedic.in',
    'https://frontdesk.knockmedic.in',
    'https://front-desk.knockmedic.in',
    'https://admin.knockmedic.in',
  ];

  const defaultDevOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:3002',
    'http://localhost:3003',
    'http://localhost:3004',
    'http://localhost:3005',
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:8080',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001',
    'http://127.0.0.1:3002',
    'http://127.0.0.1:3003',
    'http://127.0.0.1:3004',
    'http://127.0.0.1:3005',
    'http://127.0.0.1:5173',
  ];

  let origins;
  if (envOrigins.length > 0) {
    origins = [...envOrigins, ...defaultProdOrigins];
    if (!isProduction) {
      origins.push(...defaultDevOrigins);
    }
  } else {
    origins = isProduction
      ? defaultProdOrigins
      : [...defaultProdOrigins, ...defaultDevOrigins];
  }

  // Strict Security Gate: Remove localhost/dev origins in production
  if (isProduction) {
    origins = origins.filter((origin) => !isDevOrigin(origin));
  }

  return Array.from(new Set(origins));
};

const config = {
  env,
  isProd,
  port: Number(process.env.PORT) || 5000,

  mongo: {
    uri: required('MONGO_URI') || process.env.MONGODB_URI,
  },

  redis: {
    url: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  },

  jwt: {
    accessSecret:     process.env.JWT_ACCESS_SECRET  || process.env.JWT_SECRET,
    refreshSecret:    process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET,
    accessExpiresIn:  process.env.JWT_ACCESS_EXPIRES_IN  || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  },

  allowedOrigins: parseAllowedOrigins(process.env.ALLOWED_ORIGINS, isProd),

  firebase: {
    projectId:   required('FIREBASE_PROJECT_ID'),
    clientEmail: required('FIREBASE_CLIENT_EMAIL'),
    privateKey:  process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  },

  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey:    process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },

  cashfree: {
    appId:     process.env.CASHFREE_APP_ID,
    secretKey: process.env.CASHFREE_SECRET_KEY,
  },

  resend: {
    apiKey: process.env.RESEND_API_KEY,
  },

  gemini: {
    apiKey: process.env.GEMINI_API_KEY,
    model:  process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite',
  },

  // Referral programme (doctor-to-doctor). All env-overridable.
  referral: {
    creditAmount:      Number(process.env.REFERRAL_CREDIT_AMOUNT) || 100,   // flat INR on completed visit
    expiryDays:        Number(process.env.REFERRAL_EXPIRY_DAYS) || 30,
    dailyCap:          Number(process.env.REFERRAL_DAILY_CAP) || 20,
    weeklyCap:         Number(process.env.REFERRAL_WEEKLY_CAP) || 60,
    reciprocalWindowDays: Number(process.env.REFERRAL_RECIPROCAL_WINDOW_DAYS) || 30,
    reciprocalThreshold:  Number(process.env.REFERRAL_RECIPROCAL_THRESHOLD) || 5,
  },

  admin: {
    email:    process.env.ADMIN_EMAIL    || 'admin@knockmedic.com',
    password: process.env.ADMIN_PASSWORD || 'admin@knockmedic.com',
  },
};

if (!config.jwt.accessSecret) {
  throw new Error('JWT secret missing: set JWT_ACCESS_SECRET (or JWT_SECRET) in .env');
}

config.mongoUri = config.mongo.uri;

export { isDevOrigin };
export default config;
