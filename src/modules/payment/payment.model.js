import mongoose from 'mongoose';

export const PAYMENT_PURPOSES = ['appointment', 'video', 'lab', 'consultation'];
export const PAYMENT_STATUSES = ['created', 'paid', 'failed', 'refunded'];

const paymentSchema = new mongoose.Schema(
  {
    userId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    purpose:       { type: String, enum: PAYMENT_PURPOSES, required: true },
    referenceId:   { type: mongoose.Schema.Types.ObjectId, required: true },
    referenceModel:{ type: String, required: true }, // 'Appointment' | 'LabBooking'

    amount:      { type: Number, required: true }, // rupees
    amountPaise: { type: Number, required: true },
    currency:    { type: String, default: 'INR' },
    receipt:     { type: String },

    razorpayOrderId:   { type: String, index: true },
    razorpayPaymentId: { type: String, default: null },

    status: { type: String, enum: PAYMENT_STATUSES, default: 'created' },
  },
  { timestamps: true }
);

paymentSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('Payment', paymentSchema);
