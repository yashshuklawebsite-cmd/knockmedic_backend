import https from 'https';
import crypto from 'crypto';
import config from './index.js';
import { ApiError } from '../utils/apiError.js';

export const isRazorpayConfigured = () => !!(config.razorpay.keyId && config.razorpay.keySecret);
export const razorpayKeyId = () => config.razorpay.keyId;

export const ensureRazorpayConfigured = (_req, _res, next) => {
  if (!isRazorpayConfigured()) {
    return next(new ApiError(503, 'Payments are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'));
  }
  next();
};

// Create a Razorpay order via the REST API (Basic auth).
export const createRazorpayOrder = ({ amountPaise, receipt, notes = {} }) =>
  new Promise((resolve, reject) => {
    const payload = JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes });
    const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');
    const req = https.request({
      method: 'POST',
      host: 'api.razorpay.com',
      path: '/v1/orders',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        Authorization: `Basic ${auth}`,
      },
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json; try { json = JSON.parse(data); } catch { return reject(new ApiError(502, 'Invalid response from payment gateway')); }
        if (res.statusCode >= 200 && res.statusCode < 300) return resolve(json);
        const msg = json?.error?.description || 'Failed to create payment order';
        return reject(new ApiError(res.statusCode === 401 ? 500 : 502, `Payment gateway: ${msg}`));
      });
    });
    req.on('error', (e) => reject(new ApiError(502, `Payment gateway error: ${e.message}`)));
    req.write(payload);
    req.end();
  });

// Verify the checkout signature: HMAC_SHA256(order_id|payment_id, key_secret).
export const verifyPaymentSignature = (orderId, paymentId, signature) => {
  const expected = crypto.createHmac('sha256', config.razorpay.keySecret)
    .update(`${orderId}|${paymentId}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
