import Joi from 'joi';

export const transitionSchema = Joi.object({
  status: Joi.string().valid('processing', 'credited', 'failed', 'rejected').required(),
  failureReason: Joi.string().trim().max(500).optional().allow('', null),
});
