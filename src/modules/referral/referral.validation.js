import Joi from 'joi';

const objectId = Joi.string().hex().length(24);

export const createReferralSchema = Joi.object({
  appointmentId: objectId.required(),
  targetType: Joi.string().valid('doctor', 'hospital').required(),
  targetId:   objectId.required(),
  targetName: Joi.string().trim().max(200).required(),
  reason:     Joi.string().trim().max(1000).allow('', null),
  note:       Joi.string().trim().max(1000).allow('', null),
  attachments: Joi.array().items(
    Joi.object({ url: Joi.string().uri().required(), name: Joi.string().max(200).allow('', null) })
  ).max(10),
});

export const respondReferralSchema = Joi.object({
  action: Joi.string().valid('accept', 'decline').required(),
});
