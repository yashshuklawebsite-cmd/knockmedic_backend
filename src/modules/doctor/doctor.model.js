import mongoose from "mongoose";

// Shared by Doctor & Lab. `isVerified` (boolean) is kept for backward
// compatibility with existing search/listing queries; `verificationStatus`
// is the richer source of truth the admin-approval flow will drive.
export const VERIFICATION_STATUSES = ["not_submitted", "pending", "verified", "rejected"];

// Single source of truth — reused by auth.validation.js for doctor signup
export const SPECIALIZATIONS = [
  "General Physician",
  "Cardiologist",
  "Dermatologist",
  "Neurologist",
  "Orthopedist",
  "Pediatrician",
  "Psychiatrist",
  "Gynecologist",
  "Ophthalmologist",
  "ENT Specialist",
  "Urologist",
  "Oncologist",
  "Endocrinologist",
  "Pulmonologist",
  "Gastroenterologist",
  "Nephrologist",
  "Radiologist",
  "Anesthesiologist",
  "Surgeon",
  "Emergency Medicine",
  "Other",
];

// ─── Slot Sub-Schema ──────────────────────────────────────────────────────────
const SlotSchema = new mongoose.Schema(
  {
    date: { type: String, required: true },        // "YYYY-MM-DD"
    startTime: { type: String, required: true },   // "09:00"
    endTime: { type: String, required: true },     // "09:30"
    isBooked: { type: Boolean, default: false },
    appointmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Appointment",
      default: null,
    },
  },
  { _id: true }
);

// ─── Availability Schedule Sub-Schema ────────────────────────────────────────
// Defines recurring weekly schedule (Mon-Sun)
const ScheduleSchema = new mongoose.Schema(
  {
    day: {
      type: String,
      enum: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
      required: true,
    },
    isAvailable: { type: Boolean, default: true },
    startTime: { type: String, default: "09:00" }, // "HH:MM" 24hr
    endTime: { type: String, default: "17:00" },
    slotDurationMinutes: { type: Number, default: 30 },
    breakStart: { type: String, default: null },   // "13:00" lunch break
    breakEnd: { type: String, default: null },     // "14:00"
  },
  { _id: false }
);

// ─── Review Sub-Schema ───────────────────────────────────────────────────────
const ReviewSchema = new mongoose.Schema(
  {
    patientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    patientName: { type: String },
    rating: { type: Number, min: 1, max: 5, required: true },
    comment: { type: String, maxlength: 500 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

// ─── Qualification Sub-Schema ────────────────────────────────────────────────
// Structured degree entry. Legacy profiles stored qualifications as a plain
// string array (["MBBS","MD"]); the update controller + onboarding normalize
// those into { degree } objects, so both shapes stay compatible.
const QualificationSchema = new mongoose.Schema(
  {
    degree: { type: String, trim: true },              // "MBBS", "MD (Cardiology)"
    institution: { type: String, trim: true, default: null },
    year: { type: Number, default: null },             // year of completion
  },
  { _id: true }
);

export const GENDERS = ["male", "female", "other", "prefer_not_to_say"];

// ─── Main Doctor Schema ───────────────────────────────────────────────────────
const DoctorSchema = new mongoose.Schema(
  {
    // --- Identity ---
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    name: { type: String, required: true, trim: true },
    email: { type: String, lowercase: true, trim: true, default: null },
    phone: { type: String, default: null },
    profilePhoto: { type: String, default: null }, // Cloudinary URL
    gender: { type: String, enum: [...GENDERS, null], default: null },
    dateOfBirth: { type: Date, default: null },

    // --- Professional Details ---
    specialization: {
      type: String,
      required: true,
      enum: SPECIALIZATIONS,
    },
    qualifications: { type: [QualificationSchema], default: [] }, // structured degree list
    experience: { type: Number, default: 0 },    // years
    languages: [{ type: String }],               // ["Hindi", "English"]
    about: { type: String, maxlength: 1000 },

    // --- Registration & Verification ---
    medicalRegistrationNumber: { type: String, required: true, unique: true },
    issuingCouncil: { type: String, trim: true, default: null }, // e.g. "Maharashtra Medical Council"
    registrationDocument: { type: String, default: null }, // Cloudinary URL
    idProofUrl: { type: String, default: null },           // Cloudinary URL (govt ID)

    // Lifecycle: not_submitted → pending → verified | rejected.
    // MVP: signup controller auto-verifies immediately (mock admin approval).
    // Real flow later: signup leaves this 'pending'; PATCH /auth/verify/:userId
    // (admin-only) flips it — no schema change needed.
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      default: "not_submitted",
      index: true,
    },
    rejectionReason: { type: String, maxlength: 500, default: null },
    isVerified: { type: Boolean, default: false },
    verifiedAt: { type: Date, default: null },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    // --- Clinic / Practice / Hospital Details ---
    clinicName: { type: String, default: null },
    linkedHospital: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Hospital',
      default: null,
      index: true,
    },
    // Multi-hospital affiliations (PRD Section 7.3 & 8)
    hospitalAffiliations: [
      {
        hospitalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true },
        status:     { type: String, enum: ['pending', 'active', 'inactive'], default: 'pending' },
        addedAt:    { type: Date, default: Date.now },
      },
    ],
    clinicAddress: {
      line1: { type: String },
      line2: { type: String },
      city: { type: String },
      state: { type: String },
      pincode: { type: String },
    },
    location: {
      type: { type: String, enum: ["Point"], default: "Point" },
      coordinates: { type: [Number], default: [0, 0] }, // [lng, lat]
    },

    // --- Consultation Fees ---
    fees: {
      clinic: { type: Number, default: 0 },
      video: { type: Number, default: 0 },
      emergency: { type: Number, default: 0 },
    },

    // --- Consultation Modes ---
    consultationModes: {
      clinic: { type: Boolean, default: true },
      video: { type: Boolean, default: false },
      emergency: { type: Boolean, default: false },
    },

    // Optional Pay-at-Clinic in person (COD-style) for Clinic Visit only
    acceptsCashOnClinic: { type: Boolean, default: false },

    // --- Availability ---
    weeklySchedule: {
      type: [ScheduleSchema],
      default: [
        { day: "Monday", isAvailable: true, startTime: "09:00", endTime: "17:00", slotDurationMinutes: 30 },
        { day: "Tuesday", isAvailable: true, startTime: "09:00", endTime: "17:00", slotDurationMinutes: 30 },
        { day: "Wednesday", isAvailable: true, startTime: "09:00", endTime: "17:00", slotDurationMinutes: 30 },
        { day: "Thursday", isAvailable: true, startTime: "09:00", endTime: "17:00", slotDurationMinutes: 30 },
        { day: "Friday", isAvailable: true, startTime: "09:00", endTime: "17:00", slotDurationMinutes: 30 },
        { day: "Saturday", isAvailable: false },
        { day: "Sunday", isAvailable: false },
      ],
    },
    // Separate hours for video consults. Empty => reuse weeklySchedule for video.
    videoSchedule: { type: [ScheduleSchema], default: [] },

    slots: [SlotSchema],                          // Concrete generated slots
    leaveDates: [{ type: String }],               // ["YYYY-MM-DD"] doctor on leave

    // --- Status ---
    isActive: { type: Boolean, default: true },
    isOnline: { type: Boolean, default: false },  // for video/emergency availability
    acceptingAppointments: { type: Boolean, default: true },

    // --- Ratings & Reviews ---
    reviews: [ReviewSchema],
    averageRating: { type: Number, default: 0 },
    totalReviews: { type: Number, default: 0 },
    totalAppointments: { type: Number, default: 0 },

    // --- Bank / Payout ---
    bankDetails: {
      accountNumber: { type: String, default: null },
      ifscCode: { type: String, default: null },
      accountHolderName: { type: String, default: null },
      bankName: { type: String, default: null },
    },
    razorpayAccountId: { type: String, default: null },

    // --- FCM Token (Push Notifications) ---
    fcmToken: { type: String, default: null },

    // --- Earnings Vault (dashboard display source; Phase 5 wires real payouts) ---
    vault: {
      availableBalance: { type: Number, default: 0 },
      pendingBalance:   { type: Number, default: 0 },
      currency:         { type: String, default: 'INR' },
      ledger: [
        {
          type:          { type: String, enum: ['credit', 'debit'], default: 'credit' },
          amount:        { type: Number, default: 0 },
          description:   { type: String },
          status:        { type: String, enum: ['available', 'pending'], default: 'pending' },
          appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment' },
          createdAt:     { type: Date, default: Date.now },
        },
      ],
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ─── Indexes ──────────────────────────────────────────────────────────────────
DoctorSchema.index({ location: "2dsphere" });
DoctorSchema.index({ specialization: 1 });
DoctorSchema.index({ isVerified: 1, isActive: 1 });
DoctorSchema.index({ averageRating: -1 });
DoctorSchema.index({ "slots.date": 1, "slots.isBooked": 1 });

// ─── Hook: keep legacy isVerified boolean in sync with verificationStatus ────
DoctorSchema.pre("save", function () {
  // Mongoose 9 dropped callback-style middleware — use the sync/async form (no next).
  if (this.isModified("verificationStatus")) {
    this.isVerified = this.verificationStatus === "verified";
  }
});

// ─── Virtual: Full Clinic Address ────────────────────────────────────────────
DoctorSchema.virtual("fullClinicAddress").get(function () {
  const a = this.clinicAddress;
  if (!a) return null;
  return [a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(", ");
});

// ─── Method: Recalculate Average Rating ──────────────────────────────────────
DoctorSchema.methods.recalculateRating = function () {
  if (!this.reviews.length) {
    this.averageRating = 0;
    this.totalReviews = 0;
    return;
  }
  const sum = this.reviews.reduce((acc, r) => acc + r.rating, 0);
  this.averageRating = parseFloat((sum / this.reviews.length).toFixed(1));
  this.totalReviews = this.reviews.length;
};

export default mongoose.model("Doctor", DoctorSchema);