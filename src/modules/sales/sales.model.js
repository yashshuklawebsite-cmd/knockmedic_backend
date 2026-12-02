import mongoose from 'mongoose';

// ─── Sub-Schemas ─────────────────────────────────────────────────────────────

const bankDetailsSchema = new mongoose.Schema(
  {
    accountHolderName: { type: String, trim: true },
    accountNumber:     { type: String, trim: true },
    ifscCode:          { type: String, trim: true },
    bankName:          { type: String, trim: true },
    upiId:             { type: String, trim: true },
    verified:          { type: Boolean, default: false },
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status:    { type: String, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    changedAt: { type: Date, default: Date.now },
    note:      { type: String, maxlength: 300, trim: true },
  },
  { _id: false }
);

const adjustmentSchema = new mongoose.Schema(
  {
    amount:     { type: Number, required: true },
    reason:     { type: String, trim: true },
    adjustedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    adjustedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

// ─── 1. SalesProfile Schema ──────────────────────────────────────────────────

const salesProfileSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
      index: {
        unique: true,
        partialFilterExpression: { userId: { $type: 'objectId' } },
      },
    },
    role: {
      type:     String,
      enum:     ['sales_partner', 'sales_coordinator', 'sales_manager', 'sales_finance', 'sales_super_admin'],
      required: true,
      index:    true,
    },
    employeeCode: {
      type:   String,
      unique: true,
      sparse: true,
      trim:   true,
    },
    fullName: {
      type:     String,
      required: true,
      trim:     true,
    },
    phone: {
      type: String,
      trim: true,
    },
    email: {
      type:      String,
      lowercase: true,
      trim:      true,
    },
    googleEmail: {
      type:      String,
      lowercase: true,
      trim:      true,
      sparse:    true,
      index:     true,
    },
    isGoogleLinked: {
      type:    Boolean,
      default: false,
    },
    territory: {
      type:  String,
      trim:  true,
      index: true,
    },
    managerId: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'SalesProfile',
      default: null,
    },
    commissionSlabId: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'SalesCommissionSlab',
      default: null,
    },
    bankDetails: {
      type:    bankDetailsSchema,
      default: () => ({}),
    },
    status: {
      type:    String,
      enum:    ['pending_activation', 'active', 'inactive', 'suspended'],
      default: 'pending_activation',
      index:   true,
    },
    joinedAt: {
      type:    Date,
      default: Date.now,
    },
    invitedBy: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    invitedAt: {
      type:    Date,
      default: Date.now,
    },
    createdBy: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'salesprofiles',
  }
);

// ─── 2. SalesLead Schema ─────────────────────────────────────────────────────

const salesLeadSchema = new mongoose.Schema(
  {
    leadId: {
      type:     String,
      unique:   true,
      required: true,
      trim:     true,
    },
    partnerId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'SalesProfile',
      required: true,
      index:    true,
    },
    coordinatorId: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'SalesProfile',
      default: null,
      index:   true,
    },
    patientName: {
      type:     String,
      required: true,
      trim:     true,
    },
    patientPhone: {
      type:     String,
      required: true,
      trim:     true,
    },
    patientCity: {
      type: String,
      trim: true,
    },
    preferredContactTime: {
      type: String,
      trim: true,
    },
    preferredLanguage: {
      type: String,
      trim: true,
    },
    patientDob: {
      type: Date,
    },
    serviceCategory: {
      type:     String,
      required: true,
      trim:     true,
      index:    true,
    },
    serviceNotes: {
      type:      String,
      trim:      true,
      maxlength: 500,
    },
    preferredClinic: {
      type: String,
      trim: true,
    },
    preferredDate: {
      type: Date,
    },
    urgency: {
      type:    String,
      enum:    ['normal', 'urgent'],
      default: 'normal',
    },
    consentGiven: {
      type:     Boolean,
      required: true,
      default:  false,
    },
    consentTimestamp: {
      type: Date,
    },
    consentVersion: {
      type:    String,
      default: 'v1',
    },
    status: {
      type: String,
      enum: [
        'submitted',
        'verification_pending',
        'accepted',
        'rejected',
        'patient_contacted',
        'appointment_scheduled',
        'service_completed',
        'commission_review',
        'approved',
        'paid',
      ],
      default: 'submitted',
      index:   true,
    },
    statusHistory: {
      type:    [statusHistorySchema],
      default: [],
    },
    rejectionReason: {
      type: String,
      trim: true,
    },
    appointmentDate: {
      type: Date,
    },
    completionVerifiedAt: {
      type: Date,
    },
    completionVerifiedBy: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    isDuplicate: {
      type:    Boolean,
      default: false,
    },
    duplicateOfLeadId: {
      type: String,
      trim: true,
    },
    source: {
      type:    String,
      default: 'partner_portal',
    },
  },
  {
    timestamps: true,
    collection: 'salesleads',
  }
);

salesLeadSchema.index({ createdAt: -1 });

// ─── 3. SalesCommission Schema ───────────────────────────────────────────────

const salesCommissionSchema = new mongoose.Schema(
  {
    leadId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'SalesLead',
      unique:   true,
      required: true,
      index:    true,
    },
    partnerId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'SalesProfile',
      required: true,
      index:    true,
    },
    commissionSlabId: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'SalesCommissionSlab',
      default: null,
    },
    serviceCategory: {
      type: String,
      trim: true,
    },
    calculatedAmount: {
      type:    Number,
      default: 0,
    },
    finalAmount: {
      type:    Number,
      default: 0,
    },
    status: {
      type:    String,
      enum:    ['pending', 'under_review', 'approved', 'paid', 'reversed', 'clawed_back'],
      default: 'pending',
      index:   true,
    },
    approvedBy: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    approvedAt: {
      type:    Date,
      default: null,
    },
    payoutId: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'SalesPayout',
      default: null,
      index:   true,
    },
    adjustments: {
      type:    [adjustmentSchema],
      default: [],
    },
    note: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'salescommissions',
  }
);

// ─── 4. SalesPayout Schema ───────────────────────────────────────────────────

const salesPayoutSchema = new mongoose.Schema(
  {
    payoutRef: {
      type:     String,
      unique:   true,
      required: true,
      trim:     true,
    },
    partnerId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'SalesProfile',
      required: true,
      index:    true,
    },
    period: {
      type:     String,
      required: true,
      trim:     true,
      index:    true,
    },
    commissionIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref:  'SalesCommission',
      },
    ],
    totalAmount: {
      type:    Number,
      default: 0,
    },
    status: {
      type:    String,
      enum:    ['draft', 'pending_approval', 'approved', 'processing', 'paid', 'failed'],
      default: 'draft',
      index:   true,
    },
    paymentMethod: {
      type:    String,
      enum:    ['bank_transfer', 'upi'],
      default: 'bank_transfer',
    },
    utrNumber: {
      type: String,
      trim: true,
    },
    paymentDate: {
      type: Date,
    },
    approvedBy: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    processedBy: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    note: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'salespayouts',
  }
);

// ─── 5. SalesCommissionSlab Schema ───────────────────────────────────────────

const salesCommissionSlabSchema = new mongoose.Schema(
  {
    slabName: {
      type:     String,
      required: true,
      trim:     true,
    },
    serviceCategory: {
      type:     String,
      required: true,
      trim:     true,
    },
    rewardType: {
      type:    String,
      enum:    ['fixed', 'percentage'],
      default: 'fixed',
    },
    amount: {
      type:     Number,
      required: true,
    },
    effectiveFrom: {
      type:     Date,
      required: true,
    },
    effectiveTo: {
      type: Date,
    },
    isActive: {
      type:    Boolean,
      default: true,
      index:   true,
    },
    approvedBy: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    version: {
      type:    Number,
      default: 1,
    },
  },
  {
    timestamps: true,
    collection: 'salescommissionslabs',
  }
);

// ─── Model Exports (Named Exports) ───────────────────────────────────────────

export const SalesProfile = mongoose.model('SalesProfile', salesProfileSchema);
export const SalesLead = mongoose.model('SalesLead', salesLeadSchema);
export const SalesCommission = mongoose.model('SalesCommission', salesCommissionSchema);
export const SalesPayout = mongoose.model('SalesPayout', salesPayoutSchema);
export const SalesCommissionSlab = mongoose.model('SalesCommissionSlab', salesCommissionSlabSchema);

