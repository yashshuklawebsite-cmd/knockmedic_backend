import mongoose from 'mongoose';

export const PAYMENT_PURPOSES = ['appointment', 'video', 'lab', 'consultation', 'camp'];
export const PAYMENT_STATUSES = ['created', 'paid', 'failed', 'refunded'];

const paymentSchema = new mongoose.Schema(
  {
    userId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    purpose:       { type: String, enum: PAYMENT_PURPOSES, required: true },
    referenceId:   { type: mongoose.Schema.Types.ObjectId, default: null },
    referenceModel:{ type: String, default: null }, // 'Appointment' | 'LabBooking' | 'Consultation' | 'CampEvent'

    eventName:     { type: String, default: null },
    customerName:  { type: String, default: null },
    customerEmail: { type: String, default: null, index: true },
    customerPhone: { type: String, default: null },

    amount:      { type: Number, required: true }, // rupees
    amountPaise: { type: Number, required: true },
    currency:    { type: String, default: 'INR' },
    receipt:     { type: String },

    cashfreeOrderId:   { type: String, index: true },
    cashfreePaymentId: { type: String, default: null },
    cfOrderStatus:     { type: String, default: null },
    paymentMethod:     { type: String, default: null },
    paidAt:            { type: Date, default: null },

    couponCode:     { type: String, default: null },
    discountAmount: { type: Number, default: 0 },

    status: { type: String, enum: PAYMENT_STATUSES, default: 'created', index: true },
  },
  { timestamps: true }
);

paymentSchema.index({ userId: 1, createdAt: -1 });
paymentSchema.index({ purpose: 1, status: 1, createdAt: -1 });

export default mongoose.model('Payment', paymentSchema);
