import mongoose from 'mongoose';

export const WITHDRAWAL_STATUSES = ['requested', 'processing', 'credited', 'failed', 'rejected'];
export const WITHDRAWAL_OWNERS = ['doctor', 'lab'];
// Statuses that still hold funds (count against available balance).
export const ACTIVE_WITHDRAWAL_STATUSES = ['requested', 'processing', 'credited'];

const withdrawalSchema = new mongoose.Schema(
  {
    ownerType: { type: String, enum: WITHDRAWAL_OWNERS, required: true, index: true },
    ownerId:   { type: mongoose.Schema.Types.ObjectId, required: true, index: true }, // Doctor or Lab _id
    userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    amount:   { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'INR' },
    status:   { type: String, enum: WITHDRAWAL_STATUSES, default: 'requested', index: true },

    // Idempotency: a client-supplied key dedupes double-submits per owner.
    idempotencyKey: { type: String, default: null },

    // Snapshot of the payout destination at request time.
    bank: {
      accountNumberMasked: { type: String },
      ifsc:                { type: String },
      accountHolderName:   { type: String },
      bankName:            { type: String },
    },

    failureReason: { type: String, default: null },
    processedAt:   { type: Date, default: null },
    creditedAt:    { type: Date, default: null },
    invoiceUrl:    { type: String, default: null },
    processedBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // admin
  },
  { timestamps: true }
);

withdrawalSchema.index({ ownerType: 1, ownerId: 1, createdAt: -1 });
// One request per (owner, idempotencyKey) — dedupes double-clicks.
withdrawalSchema.index(
  { ownerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export default mongoose.model('Withdrawal', withdrawalSchema);
