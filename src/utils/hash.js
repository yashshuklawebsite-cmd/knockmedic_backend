import crypto from 'crypto';

// SHA-256 hex digest. Suitable for hashing high-entropy secrets like JWT
// refresh tokens before storing them (so a DB leak can't reuse them).
export const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
