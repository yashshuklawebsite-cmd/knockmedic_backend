import mongoose from 'mongoose';

export const BOOKING_TYPES   = ['lab-visit', 'home-collection'];
export const BOOKING_STATUSES = [
  'pending', 'confirmed', 'sample-collected', 'processing', 'report-ready', 'completed', 'cancelled',
];
export const PAYMENT_STATUSES = ['pending', 'pending_cash', 'paid', 'refunded', 'failed'];

// Snapshot of a booked test so history stays accurate even if the lab edits its catalog.
const bookedTestSchema = new mongoose.Schema(
  {
    testId:   { type: mongoose.Schema.Types.ObjectId, required: true },
    name:     { type: String, required: true },
    category: { type: String },
    price:    { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const labBookingSchema = new mongoose.Schema(
  {
    userId:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    labId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Lab', required: true },
    labName: { type: String }, // snapshot

    tests: { type: [bookedTestSchema], validate: (v) => v.length > 0 },

    bookingType:   { type: String, enum: BOOKING_TYPES, required: true },
    scheduledDate: { type: Date, required: true },
    scheduledSlot: { type: String }, // e.g. "09:00-10:00"

    collectionAddress: {
      line1:   { type: String },
      city:    { type: String },
      state:   { type: String },
      pincode: { type: String },
      // Optional precise pin from the patient's map picker (nullable for older
      // bookings / when the patient skips or denies location).
      lat:     { type: Number, default: null },
      lng:     { type: Number, default: null },
    },

    patient: {
      name:   { type: String },
      age:    { type: Number },
      gender: { type: String, enum: ['male', 'female', 'other'] },
      phone:  { type: String },
    },

    testsAmount:          { type: Number, required: true, min: 0 },
    homeCollectionCharge: { type: Number, default: 0 },
    totalAmount:          { type: Number, required: true, min: 0 },

    paymentMethod: { type: String, enum: ['online', 'cash_on_service'], default: 'online' },
    status:        { type: String, enum: BOOKING_STATUSES, default: 'pending' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'pending' },

    cancellation: {
      reason:      { type: String },
      cancelledAt: { type: Date },
    },
  },
  { timestamps: true }
);

labBookingSchema.index({ userId: 1, createdAt: -1 });
labBookingSchema.index({ userId: 1, status: 1 });
labBookingSchema.index({ labId: 1 });

export default mongoose.model('LabBooking', labBookingSchema);
