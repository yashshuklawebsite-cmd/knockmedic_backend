import mongoose from 'mongoose';

export const HOSPITAL_TYPES = [
  'Multispecialty', 'Super Specialty', 'General', 'Clinic', 'Nursing Home',
  'Maternity', 'Eye Care', 'Dental', 'Government', 'Trust', 'Other',
];

const hospitalSchema = new mongoose.Schema(
  {
    // ── Identity ──────────────────────────────────────────────────────────────
    name:        { type: String, required: true, trim: true },
    type:        { type: String, enum: HOSPITAL_TYPES, required: true },
    description: { type: String, maxlength: 2000 },

    // Clinical departments / specialties offered
    specialties: [{ type: String, trim: true }],

    // Idempotency / verification handle (seed uses HOSP-SEED-###)
    registrationNumber: { type: String, unique: true, sparse: true },

    // ── Media ─────────────────────────────────────────────────────────────────
    logo:   { type: String, default: null }, // Cloudinary URL
    images: [{ type: String }],

    // ── Contact ───────────────────────────────────────────────────────────────
    phone:          { type: String, required: true },
    alternatePhone: { type: String, default: null },
    email:          { type: String, lowercase: true, trim: true, default: null },
    website:        { type: String, default: null },

    // ── Location ──────────────────────────────────────────────────────────────
    address: {
      line1:   { type: String },
      line2:   { type: String },
      city:    { type: String },
      state:   { type: String },
      pincode: { type: String },
    },
    location: {
      type:        { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [0, 0] }, // [lng, lat]
    },

    // ── Services ──────────────────────────────────────────────────────────────
    emergencyAvailable: { type: Boolean, default: false },
    ambulanceAvailable: { type: Boolean, default: false },
    bedCount:           { type: Number, default: 0 },
    icuBeds:            { type: Number, default: 0 },
    facilities:         [{ type: String, trim: true }], // Pharmacy, Blood Bank, MRI, Lab...
    insuranceAccepted:  [{ type: String, trim: true }],

    timings: {
      is24x7: { type: Boolean, default: false },
      open:   { type: String, default: '09:00' },
      close:  { type: String, default: '18:00' },
    },

    // ── Ratings ───────────────────────────────────────────────────────────────
    averageRating: { type: Number, default: 0 },
    totalReviews:  { type: Number, default: 0 },

    // ── Verification / status ─────────────────────────────────────────────────
    isVerified: { type: Boolean, default: false },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    isActive:   { type: Boolean, default: true },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
hospitalSchema.index({ location: '2dsphere' });
hospitalSchema.index({ type: 1 });
hospitalSchema.index({ 'address.city': 1 });
hospitalSchema.index({ isVerified: 1, isActive: 1 });
hospitalSchema.index({ averageRating: -1 });
hospitalSchema.index({ emergencyAvailable: 1 });

// ── Virtual: full formatted address ────────────────────────────────────────────
hospitalSchema.virtual('fullAddress').get(function () {
  const a = this.address;
  if (!a) return null;
  return [a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(', ');
});

export default mongoose.model('Hospital', hospitalSchema);
