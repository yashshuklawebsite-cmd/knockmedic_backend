import { v2 as cloudinary } from 'cloudinary';
import multer from 'multer';
import config from './index.js';
import { ApiError } from '../utils/apiError.js';
import logger from '../utils/logger.js';

export const isCloudinaryConfigured = () =>
  !!(config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret);

if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: config.cloudinary.cloudName,
    api_key:    config.cloudinary.apiKey,
    api_secret: config.cloudinary.apiSecret,
    secure:     true,
  });
}

const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

// Images use resource_type 'image'; PDFs and everything else use 'raw'.
export const resourceTypeFor = (mimetype = '') =>
  mimetype.startsWith('image/') ? 'image' : 'raw';

const fileFilter = (_req, file, cb) => {
  if (ALLOWED_MIME.includes(file.mimetype)) cb(null, true);
  else cb(ApiError.badRequest('Only PDF, JPG, PNG, or WEBP files are allowed'));
};

const LIMITS = { fileSize: 10 * 1024 * 1024 };
const HOSPITAL_DOC_LIMITS = { fileSize: 5 * 1024 * 1024 }; // 5MB limit for hospital docs

// Buffer the file in memory; we upload it ourselves in the controller so that
// ALL Cloudinary errors are caught by Express (no escaping unhandled rejection).
const memoryUpload = (limits = LIMITS) => multer({ storage: multer.memoryStorage(), limits, fileFilter });
export const reportUpload       = memoryUpload();
export const prescriptionUpload = memoryUpload();
export const avatarUpload       = memoryUpload();
export const doctorDocUpload    = memoryUpload(); // degree cert / govt ID (doctor onboarding)
export const labDocUpload       = memoryUpload(); // lab ID / logo (lab onboarding)
export const hospitalDocUpload  = memoryUpload(HOSPITAL_DOC_LIMITS); // 5MB hospital legal docs

/**
 * Upload a buffer to Cloudinary, returning a promise that resolves with the
 * result or rejects with the Cloudinary error (which Express then handles).
 */
export const uploadBufferToCloudinary = (buffer, { folder, filename, mimetype }) =>
  new Promise((resolve, reject) => {
    if (!isCloudinaryConfigured()) {
      // Local dev fallback when Cloudinary env variables are not provided
      const base64 = buffer.toString('base64');
      const dataUrl = `data:${mimetype};base64,${base64}`;
      return resolve({ secure_url: dataUrl, public_id: `local_${Date.now()}` });
    }

    const public_id = `${Date.now()}_${(filename || 'file')
      .replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}`;
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: resourceTypeFor(mimetype), public_id },
      (err, result) => {
        if (err) {
          logger.error(`[Cloudinary] upload failed -> cloud="${config.cloudinary.cloudName}" ` +
            `resource_type=${resourceTypeFor(mimetype)} http_code=${err.http_code} message="${err.message}"`);
          return reject(err);
        }
        return resolve(result);
      },
    );
    stream.end(buffer);
  });

export const ensureUploadsConfigured = (_req, _res, next) => {
  if (!isCloudinaryConfigured()) {
    return next(new ApiError(503, 'File uploads are not configured. Set CLOUDINARY_* env vars.'));
  }
  next();
};

export { cloudinary };

