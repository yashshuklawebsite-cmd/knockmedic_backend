import Joi from 'joi';

export const searchQuerySchema = Joi.object({
  q:     Joi.string().trim().min(1).max(100).required(),
  type:  Joi.string().valid('doctors', 'hospitals', 'labs'), // omit = search all
  limit: Joi.number().integer().min(1).max(20).default(8),
});
