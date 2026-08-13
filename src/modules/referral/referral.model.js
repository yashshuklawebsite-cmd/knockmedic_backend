import mongoose from 'mongoose';

export const REFERRAL_STATUSES = ['pending', 'accepted', 'declined', 'visit_completed', 'expired'];
export const REFERRAL_TARGETS = ['doctor', 'hospital'];

const attachmentSchema = new mongoose.Schema(
  { url: { type: String, required: true }, name: { type: String } },
  { _id: false }
);

const referralSchema = new mongoose.Schema(
  {
    userId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
    fromDoctorId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },
    fromDoctorName:{ type: String, trim: true },

    patient: {
      name:   { type: String },
      age:    { type: Number },
      gender: { type: String, enum: ['male', 'female', 'other'] },
    },

    targetType: { type: String, enum: REFERRAL_TARGETS, required: true, default: 'doctor' },
    targetId:   { type: mongoose.Schema.Types.ObjectId, required: true },
    targetName: { type: String, trim: true },
    referredHospitalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null, index: true },

    note:        { type: String, maxlength: 1000 },
    attachments: { type: [attachmentSchema], default: [] },

    status:      { type: String, enum: REFERRAL_STATUSES, default: 'pending', index: true },
    respondedAt: { type: Date, default: null },
    visitCompletedAt: { type: Date, default: null },
    expiresAt:   { type: Date, required: true, index: true },

    walletCreditId: { type: mongoose.Schema.Types.ObjectId, ref: 'WalletLedger', default: null },

    flagged:    { type: Boolean, default: false, index: true },
    flagReason: { type: String, default: null },
  },
  { timestamps: true }
);

referralSchema.index({ fromDoctorId: 1, createdAt: -1 });
referralSchema.index({ userId: 1, createdAt: -1 });
referralSchema.index({ targetType: 1, targetId: 1, userId: 1, status: 1 });

export default mongoose.model('Referral', referralSchema);
