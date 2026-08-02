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
 * instead of only when a user hits the feature (e.g. a Razorpay 401 on payment).
 */
export const checkIntegrations = () => {
  const keyIdRaw = process.env.RAZORPAY_KEY_ID;
  const keySecretRaw = process.env.RAZORPAY_KEY_SECRET;

  // If practically nothing is set, the .env probably didn't load (wrong cwd /
  // missing dotenv.config()). Surface that explicitly — it explains many auths.
  const coreMissing = ['MONGO_URI', 'JWT_ACCESS_SECRET', 'JWT_SECRET']
    .every((k) => !process.env[k]);
  if (coreMissing) {
    logger.warn('[startup] Core env vars are all unset — .env may not be loading. ' +
      'Ensure the server runs from the backend/ directory (cwd) so dotenv finds backend/.env, ' +
      'or set env vars in your deployment.');
  }

  // ── Razorpay ──────────────────────────────────────────────────────────────
  const id = secretStatus(keyIdRaw);
  const secret = secretStatus(keySecretRaw);

  if (!id.ok || !secret.ok) {
    logger.warn(`[startup] Razorpay NOT fully configured — payments will fail. ` +
      `RAZORPAY_KEY_ID: ${id.note}; RAZORPAY_KEY_SECRET: ${secret.note}. ` +
      `Set both in backend/.env (test keys start with "rzp_test_").`);
  } else {
    // Key ID is public (it's sent to the client for checkout), so its prefix is
    // safe to log; it helps confirm test-vs-live and that no value got mangled.
    const trimmedId = keyIdRaw.trim();
    const prefix = trimmedId.slice(0, 9); // "rzp_test_" | "rzp_live_"
    const looksValid = /^rzp_(test|live)_/.test(trimmedId);
    const mode = trimmedId.startsWith('rzp_live_') ? 'LIVE' : trimmedId.startsWith('rzp_test_') ? 'TEST' : 'UNKNOWN';
    if (id.warn) logger.warn(`[startup] RAZORPAY_KEY_ID ${id.note}`);
    if (secret.warn) logger.warn(`[startup] RAZORPAY_KEY_SECRET ${secret.note}`);
    if (!looksValid) {
      logger.warn(`[startup] RAZORPAY_KEY_ID does not start with "rzp_test_"/"rzp_live_" (prefix "${prefix}") — check the value.`);
    } else {
      logger.info(`[startup] Razorpay configured — mode ${mode}, key id prefix "${prefix}…", ${secret.note}. ` +
        `(A 401 "Authentication failed" now means the id/secret pair is wrong or revoked — re-copy both from the Razorpay dashboard.)`);
    }
  }
};

export default checkIntegrations;
