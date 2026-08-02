import Joi from 'joi';
import { ApiError } from '../utils/apiError.js';

/**
 * Factory that returns Express middleware validating req.body, req.query, or req.params.
 *
 * Usage:
 *   router.post('/route', validate(mySchema), controller);
 *   router.get('/route', validate(mySchema, 'query'), controller);
 */
export const validate = (schema, source = 'body') => (req, _res, next) => {
  try {
    const { error, value } = schema.validate(req[source], {
      abortEarly: false,   // collect all errors, not just the first
      stripUnknown: true,  // silently remove fields not in schema
      convert: true,       // coerce types (e.g. "true" -> true)
    });

    if (error) {
      const errors = error.details.map((d) => ({
        field:   d.context?.key || d.path.join('.'),
        message: d.message.replace(/['"]/g, ''),
      }));
      return next(ApiError.badRequest('Validation failed', errors));
    }

    // In Express 5, req.query is a read-only getter — a plain `req.query = value`
    // throws "Cannot set property query ... which has only a getter". We instead
    // define an own data property that shadows the prototype getter. req.body and
    // req.params are normal writable properties, so a direct assignment is fine.
    if (source === 'query') {
      Object.defineProperty(req, 'query', {
        value,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    } else {
      req[source] = value;
    }

    next();
  } catch (err) {
    next(err);
  }
};

// ─── Reusable base schemas ────────────────────────────────────────────────────

export const paginationSchema = Joi.object({
  page:  Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

export const mongoIdSchema = (key = 'id') =>
  Joi.object({ [key]: Joi.string().hex().length(24).required() });
