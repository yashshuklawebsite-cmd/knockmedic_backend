/**
 * Cloudinary credentials / account diagnostic.
 * Run:  node src/scripts/cloudinaryCheck.js
 *
 * Reads the REAL failure reason from Cloudinary's `x-cld-error` response header
 * and body (the SDK hides these, which is why you only see a generic 403).
 */
import https from 'https';
import { v2 as cloudinary } from 'cloudinary';
import config from '../config/index.js';

const { cloudName, apiKey, apiSecret } = config.cloudinary;
console.log('Cloud name :', cloudName || '(missing)');
console.log('API key    :', apiKey ? apiKey.slice(0, 4) + '…' + apiKey.slice(-3) : '(missing)');
console.log('API secret :', apiSecret ? `set (${apiSecret.length} chars)` : '(missing)');
console.log('System time:', new Date().toISOString(), '\n');

cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });

// 1×1 PNG as a base64 data URI (sent in the `file` form field).
const pngDataUri =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// ── Raw signed upload so we can read status + headers + body verbatim ─────────
const rawUpload = (resourceType) => new Promise((resolve) => {
  const timestamp = Math.floor(Date.now() / 1000);
  const toSign = { folder: 'knockmedic/diagnostic', timestamp };
  const signature = cloudinary.utils.api_sign_request(toSign, apiSecret);

  const body = new URLSearchParams({
    ...toSign,
    file: pngDataUri,
    api_key: apiKey,
    signature,
  }).toString();

  const req = https.request({
    method: 'POST',
    host: 'api.cloudinary.com',
    path: `/v1_1/${cloudName}/${resourceType}/upload`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
  }, (res) => {
    let data = '';
    res.on('data', (c) => { data += c; });
    res.on('end', () => {
      resolve({
        status: res.statusCode,
        xCldError: res.headers['x-cld-error'] || null,
        server: res.headers['server'] || null,
        contentType: res.headers['content-type'] || null,
        bodySnippet: data.slice(0, 500),
      });
    });
  });
  req.on('error', (e) => resolve({ status: 'NETWORK_ERROR', message: e.message }));
  req.write(body);
  req.end();
});

(async () => {
  try {
    const ping = await cloudinary.api.ping();
    console.log('PING        :', JSON.stringify(ping), '(admin API + credentials valid)\n');
  } catch (e) {
    console.log(`PING FAILED : http_code=${e.http_code} message="${e.message}"\n`);
  }

  for (const rt of ['image', 'raw']) {
    const r = await rawUpload(rt);
    console.log(`── ${rt} upload ──`);
    console.log('  status      :', r.status);
    console.log('  x-cld-error :', r.xCldError);   // ← the REAL reason
    console.log('  server      :', r.server);
    console.log('  content-type:', r.contentType);
    console.log('  body        :', r.bodySnippet);
    console.log('');
  }
  process.exit(0);
})();
