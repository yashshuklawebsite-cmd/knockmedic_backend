import mongoose from 'mongoose';

/**
 * Stores issued refresh tokens per device/session.
 * Enables:
 *   - Token rotation (invalidate old on each refresh)
 *   - Logout from all devices
 *   - Audit trail of active sessions
 *
 * TTL index auto-deletes expired documents — keeps collection clean.
 */
const refreshTokenSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
      required: true,
      index: true,
    },

    // SHA-256 hash of the refresh token — never store the raw token.
    tokenHash: {
      type:     String,
      required: true,
      index:    true,
    },

    isRevoked: {
      type:    Boolean,
      default: false,
      index:   true,
    },

    userAgent: String,
    ip:        String,

    // Auto-expire after 31 days (1 day grace after refresh token's 30d lifetime)
    expiresAt: {
      type:    Date,
      default: () => new Date(Date.now() + 31 * 24 * 60 * 60 * 1000),
      index:   { expireAfterSeconds: 0 }, // MongoDB TTL index
    },
  },
  { timestamps: true }
);

// Compound index for the common query pattern in refresh flow
refreshTokenSchema.index({ userId: 1, isRevoked: 1 });

export default mongoose.model('RefreshToken', refreshTokenSchema);
