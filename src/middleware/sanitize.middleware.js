import mongoSanitize from 'express-mongo-sanitize';

/**
 * NoSQL-injection sanitizer compatible with Express 5.
 *
 * The stock `mongoSanitize()` middleware REPLACES req.query with a sanitized
 * copy. In Express 5, req.query is a read-only getter, so that reassignment
 * throws "Cannot set property query ... which has only a getter" on EVERY
 * request. Here we sanitize each container IN PLACE instead — the library's
 * `.sanitize()` mutates and returns the same object, so nothing is reassigned.
 *
 * Strips keys containing '$' or '.' that could otherwise alter Mongo query
 * semantics (e.g. { "$gt": "" } operator injection).
 */
export const sanitizeRequest = (req, _res, next) => {
  for (const key of ['body', 'params', 'query']) {
    const container = req[key];
    if (container && typeof container === 'object') {
      mongoSanitize.sanitize(container); // in-place, no reassignment
    }
  }
  next();
};

export default sanitizeRequest;
