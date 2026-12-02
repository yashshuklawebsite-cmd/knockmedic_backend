import https from 'https';
import crypto from 'crypto';
import config from './index.js';
import { ApiError } from '../utils/apiError.js';

export const isCashfreeConfigured = () => !!(config.cashfree?.appId && config.cashfree?.secretKey);

export const isCashfreeProduction = () => {
  if (process.env.CASHFREE_ENV === 'sandbox') return false;
  if (process.env.CASHFREE_ENV === 'production') return true;
  return process.env.NODE_ENV === 'production';
};

const getCashfreeHost = () => (isCashfreeProduction() ? 'api.cashfree.com' : 'sandbox.cashfree.com');

export const ensureCashfreeConfigured = (_req, _res, next) => {
  if (!isCashfreeConfigured()) {
    return next(new ApiError(503, 'Payments not configured. Set CASHFREE_APP_ID and CASHFREE_SECRET_KEY.'));
  }
  next();
};

const requestCashfree = ({ method, path, payload = null, parseAsArrayFallback = false }) =>
  new Promise((resolve, reject) => {
    const headers = {
      'x-api-version': '2023-08-01',
      'x-client-id': config.cashfree.appId,
      'x-client-secret': config.cashfree.secretKey,
    };
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = https.request({ method, host: getCashfreeHost(), path, headers }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json;
        try {
          json = JSON.parse(data);
        } catch {
          return reject(new ApiError(502, 'Invalid response from payment gateway'));
        }
        if (method === 'POST' && (res.statusCode < 200 || res.statusCode >= 300)) {
          return reject(new ApiError(502, `Cashfree: ${json?.message || 'Order creation failed'}`));
        }
        if (parseAsArrayFallback) {
          return resolve(Array.isArray(json) ? json : []);
        }
        return resolve(json);
      });
    });

    req.on('error', (e) => reject(new ApiError(502, `Payment gateway error: ${e.message}`)));
    if (payload !== null) req.write(payload);
    req.end();
  });

// Create a Cashfree order via REST API
export const createCashfreeOrder = ({ amountRupees, orderId, customerName, customerEmail, customerPhone, notes = {} }) => {
  const payload = JSON.stringify({
    order_id: orderId,
    order_amount: amountRupees,
    order_currency: 'INR',
    customer_details: {
      customer_id: notes.userId || 'guest',
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone || '9999999999',
    },
    order_meta: {
      return_url: `${process.env.FRONTEND_URL || 'http://localhost:5174'}/register?payment=success`,
      notify_url: `${process.env.BACKEND_URL || 'http://localhost:5000'}/api/v1/payments/webhook`,
    },
    order_note: notes.purpose || '',
  });
  return requestCashfree({ method: 'POST', path: '/pg/orders', payload });
};

// Verify Cashfree webhook signature (supports PG 2023-08-01 timestamp+rawBody and rawBody fallback)
export const verifyCashfreeSignature = (rawBody, signature, timestamp = '') => {
  if (!rawBody || !signature || !config.cashfree?.secretKey) return false;
  const payloadToSign = timestamp ? `${timestamp}${rawBody}` : rawBody;
  const expected = crypto.createHmac('sha256', config.cashfree.secretKey)
    .update(payloadToSign)
    .digest('base64');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const sigBuf = Buffer.from(String(signature), 'utf8');
  if (expectedBuf.length !== sigBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, sigBuf);
};

// Fetch payment status from Cashfree for an order
export const getCashfreeOrderStatus = (cfOrderId) =>
  requestCashfree({ method: 'GET', path: `/pg/orders/${encodeURIComponent(cfOrderId)}` });

// Fetch payment attempts list from Cashfree for an order
export const getCashfreeOrderPayments = (cfOrderId) =>
  requestCashfree({
    method: 'GET',
    path: `/pg/orders/${encodeURIComponent(cfOrderId)}/payments`,
    parseAsArrayFallback: true,
  });

// Normalize Cashfree order status + payment attempt payload into canonical payment fields
export const extractCashfreePaymentSnapshot = (orderStatus, attempts = [], fallback = {}) => {
  const paidAttempt = attempts.find((p) => p?.payment_status === 'SUCCESS') || attempts[0] || null;
  const cfStatus = orderStatus?.order_status || fallback.cfOrderStatus || null;
  let nextStatus = fallback.status || 'created';

  if (cfStatus === 'PAID' || paidAttempt?.payment_status === 'SUCCESS') {
    nextStatus = 'paid';
  } else if (['EXPIRED', 'TERMINATED'].includes(cfStatus)) {
    nextStatus = 'failed';
  }

  const nextPaymentId = paidAttempt?.cf_payment_id
    ? String(paidAttempt.cf_payment_id)
    : (orderStatus?.cf_order_id ? String(orderStatus.cf_order_id) : (fallback.cashfreePaymentId || null));
  const nextMethod = paidAttempt?.payment_group || fallback.paymentMethod || null;
  const nextPaidAt =
    nextStatus === 'paid'
      ? (paidAttempt?.payment_time ? new Date(paidAttempt.payment_time) : (fallback.paidAt || new Date()))
      : (fallback.paidAt || null);

  return { cfStatus, nextStatus, nextPaymentId, nextMethod, nextPaidAt };
};
