import mongoose from 'mongoose';

const addressSchema = new mongoose.Schema(
  {
    label:   { type: String, enum: ['home', 'work', 'other'], default: 'home' },
    street:  { type: String, trim: true },
    city:    { type: String, trim: true },
    state:   { type: String, trim: true },
    country: { type: String, trim: true, default: 'India' },
    pincode: { type: String, trim: true },
    isDefault: { type: Boolean, default: false },
  },
  { _id: true }
);

const emergencyContactSchema = new mongoose.Schema(
  {
    name:         { type: String, required: true, trim: true },
    relationship: { type: String, trim: true },
    phone:        { type: String, required: true },
  },
  { _id: true }
);

const medicalInfoSchema = new mongoose.Schema(
  {
    bloodGroup: {
      type: String,
      enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
    },
    allergies:       [String],
    chronicDiseases: [String],
    currentMeds:     [String],
    height:          Number, // in cm
    weight:          Number, // in kg
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    // ── Identity ──────────────────────────────────────────────────────────────
    firebaseUid: {
      type:     String,
      unique:   true,
      sparse:   true,
      index:    true,
    },

    authProvider: {
      type:     String,
      enum:     ['google', 'apple', 'phone', 'email', 'staff', 'local', 'sales'],
      required: true,
      default:  'phone',
    },

    loginId: {
      type:     String,
      unique:   true,
      sparse:   true,
      trim:     true,
      index:    true,
    },

    password: {
      type:     String,
      select:   false,
    },

    // ── Role (RBAC) ───────────────────────────────────────────────────────────
    // Every account starts as 'patient' (existing users are unaffected — the
    // default applies to them on read). Role is upgraded exactly once via
    // POST /auth/signup/doctor | /auth/signup/lab. Admins are set manually in DB.
    role: {
      type:    String,
      enum:    ['patient', 'doctor', 'lab', 'ambulance_driver', 'hospital', 'admin', 'ops', 'front_desk', 'sales_partner', 'sales_coordinator', 'sales_manager', 'sales_finance', 'sales_super_admin'],
      default: 'patient',
      index:   true,
    },

    // ── Basic Info ────────────────────────────────────────────────────────────
    name: {
      type:    String,
      default: 'KnockMedic User',
      trim:    true,
    },

    email: {
      type:      String,
      lowercase: true,
      unique:    true,    // unique among users who HAVE an email...
      sparse:    true,    // ...but sparse skips users without one (phone-only)
      trim:      true,
    },

    phone: {
      type:   String,
      unique: true,
      sparse: true,
    },

    avatar: String,

    dateOfBirth: Date,

    gender: {
      type: String,
      enum: ['male', 'female', 'other'],
    },

    // ── Profile Completion Flag ───────────────────────────────────────────────
    isProfileComplete: {
      type:    Boolean,
      default: false,
      index:   true,
    },

    // ── Addresses (multiple) ──────────────────────────────────────────────────
    addresses: {
      type:    [addressSchema],
      default: [],
    },

    // ── Emergency Contacts ────────────────────────────────────────────────────
    emergencyContacts: {
      type:    [emergencyContactSchema],
      default: [],
    },

    // ── Medical Information ───────────────────────────────────────────────────
    medicalInfo: {
      type:    medicalInfoSchema,
      default: {},
    },

    // ── Geolocation (for nearby services) ────────────────────────────────────
    location: {
      type: {
        type:        String,
        enum:        ['Point'],
        default:     'Point',
      },
      coordinates: {
        type:    [Number], // [longitude, latitude]
        default: [0, 0],
      },
      lastUpdated: {
        type:    Date,
        default: Date.now,
      },
    },

    // ── Device / Notifications ────────────────────────────────────────────────
    fcmToken: String,

    // ── Audit ─────────────────────────────────────────────────────────────────
    lastLogin: {
      type:    Date,
      default: Date.now,
    },

    // ── Soft Delete ───────────────────────────────────────────────────────────
    isDeleted:  { type: Boolean, default: false, index: true },
    deletedAt:  Date,
  },
  {
    timestamps: true,
    toJSON:     { virtuals: true },
    toObject:   { virtuals: true },
  }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
// email & phone indexes are declared inline on the fields (unique + sparse),
// so they are intentionally NOT repeated here to avoid duplicate-index warnings.
userSchema.index({ location: '2dsphere' });
userSchema.index({ isDeleted: 1, createdAt: -1 });

// ── Virtuals ──────────────────────────────────────────────────────────────────
userSchema.virtual('age').get(function () {
  if (!this.dateOfBirth) return null;
  const diff = Date.now() - this.dateOfBirth.getTime();
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
});

// Body Mass Index, derived from medical height (cm) + weight (kg).
userSchema.virtual('bmi').get(function () {
  const h = this.medicalInfo?.height;
  const w = this.medicalInfo?.weight;
  if (!h || !w) return null;
  const m = h / 100;
  return +(w / (m * m)).toFixed(1);
});

// ── Instance Methods ──────────────────────────────────────────────────────────
userSchema.methods.checkProfileComplete = function () {
  return !!(this.name && this.dateOfBirth && this.gender);
};

export default mongoose.model('User', userSchema);
