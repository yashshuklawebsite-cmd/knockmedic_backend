import Joi from 'joi';

const attachment = Joi.object({
  url: Joi.string().uri().required(),
  name: Joi.string().max(200).allow('', null),
});

export const sendMessageSchema = Joi.object({
  message: Joi.string().trim().min(1).max(4000).required(),
  attachments: Joi.array().items(attachment).max(5),
});

export const threadStatusSchema = Joi.object({
  status: Joi.string().valid('open', 'resolved').required(),
});
