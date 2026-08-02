import mongoose from 'mongoose';

export const LEDGER_TYPES = ['referral_credit', 'withdrawal', 'other'];
export const LEDGER_STATUSES = ['pending', 'settled', 'reversed'];

const walletLedgerSchema = new mongoose.Schema(
  {
    doctorId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, index: true },
    amount:        { type: Number, required: true, min: 0 },
    type:          { type: String, enum: LEDGER_TYPES, required: true, index: true },
    referenceId:   { type: mongoose.Schema.Types.ObjectId, default: null },
    referenceModel:{ type: String, default: null },
    status:        { type: String, enum: LEDGER_STATUSES, default: 'pending', index: true },
    note:          { type: String, default: null },
    settledAt:     { type: Date, default: null },
    reversedAt:    { type: Date, default: null },
    reversedReason:{ type: String, default: null },
  },
  { timestamps: true }
);

walletLedgerSchema.index({ doctorId: 1, createdAt: -1 });

export default mongoose.model('WalletLedger', walletLedgerSchema);
