import mongoose from 'mongoose';
import { VERIFICATION_STATUSES } from '../doctor/doctor.model.js';

export const LAB_TYPES = [
  'Diagnostic Lab', 'Pathology', 'Radiology', 'Collection Center', 'Multi-Modality',
];

export const TEST_CATEGORIES = [
  'Blood', 'Urine', 'Imaging', 'Cardiology', 'Diabetes', 'Thyroid',
  'Liver', 'Kidney', 'Full Body Checkup', 'COVID-19', 'Vitamin', 'Hormone', 'Other',
];

// ─── Test sub-schema (catalog item offered by a lab) ──────────────────────────
const labTestSchema = new mongoose.Schema(
  {
    name:        { type: String, required: true, trim: true },
    code:        { type: String, trim: true },
    category:    { type: String, enum: TEST_CATEGORIES, default: 'Other' },
    description: { type: String, maxlength: 500 },
    price:           { type: Number, required: true, min: 0 },
    discountedPrice: { type: Number, min: 0, default: null },
    sampleType:      { type: String, default: 'Blood' },
    fastingRequired: { type: Boolean, default: false },
    reportTimeHours: { type: Number, default: 24 },
    homeCollectionAvailable: { type: Boolean, default: true },
    // Extra fee (₹) charged when the patient chooses home collection. 0/null = free.
    // Applied ONCE per booking (the highest among the selected tests), not per test.
    homeCollectionFee:       { type: Number, default: 0, min: 0 },
    isActive:                { type: Boolean, default: true }, // soft-disable (hide from catalog)
  },
  { _id: true }
);

export const LAB_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// One weekday's open/close hours.
const labDaySchema = new mongoose.Schema(
  {
    day:       { type: String, enum: LAB_DAYS, required: true },
    isOpen:    { type: Boolean, default: true },
    openTime:  { type: String, default: '09:00' },  // 'HH:MM' 24h
    closeTime: { type: String, default: '18:00' },
  },
  { _id: false }
);

const blockedDateSchema = new mongoose.Schema(
  {
    date:   { type: String, required: true }, // 'YYYY-MM-DD'
    reason: { type: String, default: '', maxlength: 120 },
  },
  { _id: false }
);

// Shared booking availability config for a lab.
const labAvailabilitySchema = new mongoose.Schema(
  {
    weeklySchedule: {
      type: [labDaySchema],
      default: () => LAB_DAYS.map((d, i) => ({ day: d, isOpen: i < 6, openTime: '09:00', closeTime: '18:00' })),
    },
    slotDurationMinutes: { type: Number, default: 60, min: 15, max: 240 },
    maxBookingsPerSlot:  { type: Number, default: 5, min: 1, max: 100 },
    advanceBookingDays:  { type: Number, default: 7, min: 1, max: 90 },
    blockedDates:        { type: [blockedDateSchema], default: [] },
  },
  { _id: false }
);

const labSchema = new mongoose.Schema(
  {
    // Owner account (provider login). Sparse + unique: seeded/marketplace labs
    // have no owner account, but a user can own at most one lab.
    userId: {
      type:   mongoose.Schema.Types.ObjectId,
      ref:    'User',
      unique: true,
      sparse: true,
      default: null,
    },
    ownerName: { type: String, trim: true, default: null }, // owner / contact person

    name:        { type: String, required: true, trim: true },
    type:        { type: String, enum: LAB_TYPES, default: 'Diagnostic Lab' },
    description: { type: String, maxlength: 2000 },

    registrationNumber: { type: String, unique: true, sparse: true }, // lab licence/registration no.
    accreditations:     [{ type: String, trim: true }], // NABL, ISO, CAP
    idProofUrl:         { type: String, default: null }, // Cloudinary URL (owner govt ID)

    logo:   { type: String, default: null },
    images: [{ type: String }],

    phone:   { type: String, required: true },
    email:   { type: String, lowercase: true, trim: true, default: null },
    website: { type: String, default: null },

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

    homeCollectionAvailable: { type: Boolean, default: false },
    homeCollectionCharge:    { type: Number, default: 0 },
    acceptsCashOnService:    { type: Boolean, default: false },

    timings: {
      is24x7: { type: Boolean, default: false },
      open:   { type: String, default: '07:00' },
      close:  { type: String, default: '21:00' },
    },

    tests: { type: [labTestSchema], default: [] },

    // Booking availability (shared for Visit Lab + Home Collection in v1).
    availability: { type: labAvailabilitySchema, default: () => ({}) },

    averageRating: { type: Number, default: 0 },
    totalReviews:  { type: Number, default: 0 },

    // Lifecycle: not_submitted → pending → verified | rejected.
    // MVP: auto-verified at signup (mock admin approval) — see auth.controller.js.
    verificationStatus: {
      type:    String,
      enum:    VERIFICATION_STATUSES,
      default: 'not_submitted',
      index:   true,
    },
    rejectionReason: { type: String, maxlength: 500, default: null },
    isVerified: { type: Boolean, default: false },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    isActive:   { type: Boolean, default: true },

    // --- Bank / Payout ---
    bankDetails: {
      accountNumber:     { type: String, default: null },
      ifscCode:          { type: String, default: null },
      accountHolderName: { type: String, default: null },
      bankName:          { type: String, default: null },
    },

    // --- Earnings Vault (dashboard display source; Phase 5 wires real payouts) ---
    vault: {
      availableBalance: { type: Number, default: 0 },
      pendingBalance:   { type: Number, default: 0 },
      currency:         { type: String, default: 'INR' },
      ledger: [
        {
          type:        { type: String, enum: ['credit', 'debit'], default: 'credit' },
          amount:      { type: Number, default: 0 },
          description: { type: String },
          status:      { type: String, enum: ['available', 'pending'], default: 'pending' },
          bookingId:   { type: mongoose.Schema.Types.ObjectId, ref: 'LabBooking' },
          createdAt:   { type: Date, default: Date.now },
        },
      ],
    },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

labSchema.index({ location: '2dsphere' });
labSchema.index({ 'address.city': 1 });
labSchema.index({ isVerified: 1, isActive: 1 });
labSchema.index({ averageRating: -1 });
labSchema.index({ homeCollectionAvailable: 1 });
labSchema.index({ 'tests.category': 1 });

// Keep legacy isVerified boolean in sync with verificationStatus
labSchema.pre('save', function () {
  // Mongoose 9 dropped callback-style middleware — use the sync/async form (no next).
  if (this.isModified('verificationStatus')) {
    this.isVerified = this.verificationStatus === 'verified';
  }
});

labSchema.virtual('fullAddress').get(function () {
  const a = this.address;
  if (!a) return null;
  return [a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(', ');
});

export default mongoose.model('Lab', labSchema);
