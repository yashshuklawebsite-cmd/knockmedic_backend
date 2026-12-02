import logger from '../utils/logger.js';

// Redact a secret to a safe fingerprint: never log the value, only whether it's
// present and its length (length mismatches are a common copy-paste symptom).
const secretStatus = (raw) => {
  if (raw === undefined || raw === null || raw === '') return { ok: false, note: 'MISSING' };
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: false, note: 'EMPTY (whitespace only)' };
  if (trimmed !== raw) return { ok: true, warn: true, note: `set but has surrounding whitespace (length ${trimmed.length}) — likely breaks auth` };
  return { ok: true, note: `set (length ${trimmed.length})` };
};

/**
 * Boot-time sanity check for third-party credentials. Logs presence/health
 * WITHOUT ever printing secret values, so a misconfiguration (missing/empty/
 * whitespace-wrapped keys, or a `.env` that never loaded) is caught at startup
 * instead of only when a user hits the feature (e.g. a Cashfree 401 on payment).
 */
export const checkIntegrations = () => {
  const appIdRaw = process.env.CASHFREE_APP_ID;
  const secretKeyRaw = process.env.CASHFREE_SECRET_KEY;

  // If practically nothing is set, the .env probably didn't load (wrong cwd /
  // missing dotenv.config()). Surface that explicitly — it explains many auths.
  const coreMissing = ['MONGO_URI', 'JWT_ACCESS_SECRET', 'JWT_SECRET']
    .every((k) => !process.env[k]);
  if (coreMissing) {
    logger.warn('[startup] Core env vars are all unset — .env may not be loading. ' +
      'Ensure the server runs from the backend/ directory (cwd) so dotenv finds backend/.env, ' +
      'or set env vars in your deployment.');
  }

  // ── Cashfree ──────────────────────────────────────────────────────────────
  const id = secretStatus(appIdRaw);
  const secret = secretStatus(secretKeyRaw);

  if (!id.ok || !secret.ok) {
    logger.warn(`[startup] Cashfree NOT fully configured — payments will fail. ` +
      `CASHFREE_APP_ID: ${id.note}; CASHFREE_SECRET_KEY: ${secret.note}. ` +
      `Set both in backend/.env.`);
  } else {
    const mode = process.env.NODE_ENV === 'production' ? 'LIVE' : 'SANDBOX';
    if (id.warn) logger.warn(`[startup] CASHFREE_APP_ID ${id.note}`);
    if (secret.warn) logger.warn(`[startup] CASHFREE_SECRET_KEY ${secret.note}`);
    logger.info(`[startup] Cashfree configured — mode ${mode}, appId ${id.note}, secret ${secret.note}.`);
  }
};

export default checkIntegrations;
