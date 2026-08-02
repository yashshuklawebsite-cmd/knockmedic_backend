import jwt from 'jsonwebtoken';
import config from '../config/index.js';

/**
 * Generates a short-lived access token (15m default)
 */
export const generateAccessToken = (userId) =>
  jwt.sign({ userId, type: 'access' }, config.jwt.accessSecret, {
    expiresIn: config.jwt.accessExpiresIn,
    issuer: 'knockmedic',
  });

/**
 * Generates a long-lived refresh token (30d default)
 * Signed with a DIFFERENT secret so a leaked access secret can't forge refresh tokens
 */
export const generateRefreshToken = (userId) =>
  jwt.sign({ userId, type: 'refresh' }, config.jwt.refreshSecret, {
    expiresIn: config.jwt.refreshExpiresIn,
    issuer: 'knockmedic',
  });

/**
 * Returns both tokens as a pair — always issue together
 */
export const generateTokenPair = (userId) => ({
  accessToken:  generateAccessToken(userId),
  refreshToken: generateRefreshToken(userId),
});

/**
 * Verifies an access token. Throws on failure.
 */
export const verifyAccessToken = (token) => {
  const payload = jwt.verify(token, config.jwt.accessSecret, { issuer: 'knockmedic' });
  if (payload.type !== 'access') throw new Error('Invalid token type');
  return payload;
};

/**
 * Verifies a refresh token. Throws on failure.
 */
export const verifyRefreshToken = (token) => {
  const payload = jwt.verify(token, config.jwt.refreshSecret, { issuer: 'knockmedic' });
  if (payload.type !== 'refresh') throw new Error('Invalid token type');
  return payload;
};
