import Joi from 'joi';

export const withdrawSchema = Joi.object({
  amount: Joi.number().min(1).max(10000000).required(),
});

export const bankSchema = Joi.object({
  accountNumber: Joi.string().trim().pattern(/^\d{6,18}$/).required().messages({ 'string.pattern.base': 'Enter a valid account number' }),
  ifscCode: Joi.string().trim().pattern(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/).required().messages({ 'string.pattern.base': 'Enter a valid IFSC code' }),
  accountHolderName: Joi.string().trim().min(2).max(120).required(),
  bankName: Joi.string().trim().max(120).allow('', null),
});

export const vaultWithdrawSchema = Joi.object({
  amount: Joi.number().min(1).max(10000000).required(),
  idempotencyKey: Joi.string().trim().max(100).optional().allow('', null),
});
