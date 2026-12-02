import Joi from 'joi';

export const salesLoginSchema = Joi.object({
  loginId:  Joi.string().trim().required(),
  password: Joi.string().required(),
});

export const createLeadSchema = Joi.object({
  patientName:          Joi.string().trim().min(2).max(100).required(),
  patientPhone:         Joi.string().trim().pattern(/^[6-9]\d{9}$/).required(),
  patientCity:          Joi.string().trim().optional().allow(null, ''),
  preferredContactTime: Joi.string().trim().optional().allow(null, ''),
  preferredLanguage:    Joi.string().trim().optional().allow(null, ''),
  patientDob:           Joi.date().optional().allow(null),
  serviceCategory:      Joi.string().trim().required(),
  serviceNotes:         Joi.string().trim().max(500).optional().allow(null, ''),
  preferredClinic:      Joi.string().trim().optional().allow(null, ''),
  preferredDate:        Joi.date().optional().allow(null),
  urgency:              Joi.string().valid('normal', 'urgent').default('normal'),
  consentGiven:         Joi.boolean().valid(true).required().messages({
    'any.only':     'Patient consent is required',
    'any.required': 'Patient consent is required',
  }),
  consentVersion:       Joi.string().trim().default('v1'),
});

export const updateLeadStatusSchema = Joi.object({
  status: Joi.string()
    .valid(
      'accepted',
      'rejected',
      'patient_contacted',
      'appointment_scheduled',
      'service_completed',
      'commission_review'
    )
    .required(),
  note: Joi.string().trim().max(300).optional().allow(null, ''),
  rejectionReason: Joi.string().trim().when('status', {
    is: 'rejected',
    then: Joi.required(),
    otherwise: Joi.optional().allow(null, ''),
  }),
  appointmentDate: Joi.date().when('status', {
    is: 'appointment_scheduled',
    then: Joi.required(),
    otherwise: Joi.optional().allow(null),
  }),
});

export const createSalesUserSchema = Joi.object({
  fullName:  Joi.string().trim().min(2).max(100).required(),
  email:     Joi.string().email().lowercase().trim().required(),
  phone:     Joi.string().trim().pattern(/^[6-9]\d{9}$/).required(),
  role:      Joi.string()
    .valid(
      'sales_partner',
      'sales_coordinator',
      'sales_manager',
      'sales_finance',
      'sales_super_admin'
    )
    .required(),
  territory: Joi.string().trim().optional().allow(null, ''),
  managerId: Joi.string().trim().optional().allow(null, ''),
  password:  Joi.string().min(8).required(),
});

export const bankDetailsSchema = Joi.object({
  accountHolderName: Joi.string().trim().required(),
  accountNumber:     Joi.string().trim().pattern(/^\d{9,18}$/).required(),
  ifscCode:          Joi.string().trim().pattern(/^[A-Z]{4}0[A-Z0-9]{6}$/).required(),
  bankName:          Joi.string().trim().required(),
  upiId:             Joi.string().trim().optional().allow(null, ''),
});

export const commissionApprovalSchema = Joi.object({
  commissionId: Joi.string().trim().optional(),
  action:       Joi.string().valid('approve', 'reject', 'adjust').optional(),
  status:       Joi.string().valid('approved', 'rejected', 'under_review', 'pending').optional(),
  finalAmount:  Joi.number().min(0).optional().allow(null),
  note:         Joi.string().trim().max(300).optional().allow(null, ''),
}).or('action', 'status');

export const createPayoutSchema = Joi.object({
  partnerId:     Joi.string().trim().required(),
  period:        Joi.string().trim().pattern(/^\d{4}-\d{2}$/).required(),
  commissionIds: Joi.array().items(Joi.string().trim()).min(1).required(),
});

export const updatePayoutSchema = Joi.object({
  status: Joi.string()
    .valid('approved', 'processing', 'paid', 'failed')
    .required(),
  utrNumber: Joi.string().trim().when('status', {
    is: 'paid',
    then: Joi.required(),
    otherwise: Joi.optional().allow(null, ''),
  }),
  paymentDate: Joi.date().when('status', {
    is: 'paid',
    then: Joi.required(),
    otherwise: Joi.optional().allow(null),
  }),
  note: Joi.string().trim().max(300).optional().allow(null, ''),
});

export const inviteMemberSchema = Joi.object({
  fullName:    Joi.string().trim().min(2).max(100).required(),
  googleEmail: Joi.string().trim().email().lowercase().required(),
  role:        Joi.string()
    .valid(
      'sales_partner',
      'sales_coordinator',
      'sales_manager',
      'sales_finance',
      'sales_super_admin'
    )
    .required(),
  territory:   Joi.string().trim().optional().allow(null, ''),
  managerId:   Joi.string().trim().optional().allow(null, ''),
});

