import Joi from 'joi';

export const startSessionSchema = Joi.object({
  language: Joi.string().trim().max(30),
});

export const messageSchema = Joi.object({
  text: Joi.string().trim().min(2).max(2000).required(),
});
