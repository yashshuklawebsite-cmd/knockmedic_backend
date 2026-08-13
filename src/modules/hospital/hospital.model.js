import mongoose from 'mongoose';

export const HOSPITAL_TYPES = [
  'Multispecialty', 'Super Specialty', 'General', 'Clinic', 'Nursing Home',
  'Maternity', 'Eye Care', 'Dental', 'Government', 'Trust', 'Other',
];

export const HOSPITAL_STATUSES = [
  'draft', 'pending_review', 'changes_requested', 'rejected', 'active', 'suspended',
];

const documentSchema = new mongoose.Schema(
  {
    registrationCertificate:     { type: String, default: null },
    pan:                         { type: String, default: null },
    gst:                         { type: String, default: null },
    clinicalEstablishmentLicense:{ type: String, default: null },
  },
  { _id: false }
);

const documentItemMetaSchema = new mongoose.Schema(
  {
    type:          { type: String, required: true }, // registrationCertificate, pan, gst, clinicalEstablishmentLicense
    url:           { type: String, required: true },
    uploadedAt:    { type: Date, default: Date.now },
    expiryDate:    { type: Date, default: null },
    status:        { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    rejectionReason:{ type: String, default: null },
  },
  { _id: false }
);

const pendingChangesSchema = new mongoose.Schema(
  {
    registrationNumber: { type: String, default: null },
    documents:          { type: documentSchema, default: null },
    submittedAt:        { type: Date, default: Date.now },
    status:             { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    rejectionReason:    { type: String, default: null },
  },
  { _id: false }
);

const hospitalSchema = new mongoose.Schema(
  {
    // ── Identity & Owner ──────────────────────────────────────────────────────
    userId: {
      type:   mongoose.Schema.Types.ObjectId,
      ref:    'User',
      unique: true,
      sparse: true,
      index:  true,
    },
    name:          { type: String, required: true, trim: true },
    type:          { type: String, enum: HOSPITAL_TYPES, required: true, default: 'General' },
    contactPerson: { type: String, trim: true, default: null },
    description:   { type: String, maxlength: 2000 },

    // Clinical departments / specialties offered
    specialties: [{ type: String, trim: true }],

    // Idempotency / verification handle
    registrationNumber: { type: String, unique: true, sparse: true },

    // ── Media ─────────────────────────────────────────────────────────────────
    logo:   { type: String, default: null }, // Cloudinary / Storage URL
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

    // ── Services & Lab ────────────────────────────────────────────────────────
    emergencyAvailable: { type: Boolean, default: false },
    ambulanceAvailable: { type: Boolean, default: false },
    offersLabServices:  { type: Boolean, default: false },
    labServices:        [{ type: String, trim: true }], // Pathology, Radiology, Biochemistry...
    labTestCatalog: [
      new mongoose.Schema(
        {
          name:            { type: String, required: true, trim: true },
          category:        { type: String, default: 'Other' },
          price:           { type: Number, required: true, min: 0 },
          turnaroundTime:  { type: String, default: '24 hours' },
          fastingRequired: { type: Boolean, default: false },
          isActive:        { type: Boolean, default: true },
        },
        { timestamps: true }
      ),
    ],
    bedCount:           { type: Number, default: 0 },
    icuBeds:            { type: Number, default: 0 },
    ambulanceCount:     { type: Number, default: 0 },
    facilities:         [{ type: String, trim: true }], // Pharmacy, Blood Bank, MRI, Lab...
    insuranceAccepted:  [{ type: String, trim: true }],

    timings: {
      is24x7: { type: Boolean, default: false },
      open:   { type: String, default: '09:00' },
      close:  { type: String, default: '18:00' },
    },

    // ── Legal Documents & Metadata ───────────────────────────────────────────
    documents:     { type: documentSchema, default: () => ({}) },
    documentsMeta: [documentItemMetaSchema],

    // ── Pending Ops Verification Changes (Active Hospital Edits) ─────────────
    pendingChanges: { type: pendingChangesSchema, default: null },

    // ── Relational Links & Config Flags ──────────────────────────────────────
    linkedDoctors: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Doctor' }],
    linkedLab:     { type: mongoose.Schema.Types.ObjectId, ref: 'Lab', default: null },
    staff: [
      {
        userId:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        name:    { type: String, required: true, trim: true },
        phone:   { type: String, trim: true },
        status:  { type: String, enum: ['active', 'inactive'], default: 'active' },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    showReferralSource: { type: Boolean, default: true },

    // ── Ratings ───────────────────────────────────────────────────────────────
    averageRating: { type: Number, default: 0 },
    totalReviews:  { type: Number, default: 0 },

    // ── Verification / Status Workflow ─────────────────────────────────────────
    profileSubmitted: { type: Boolean, default: false, index: true },
    status: {
      type:    String,
      enum:    HOSPITAL_STATUSES,
      default: 'draft',
      index:   true,
    },
    rejectionReason: { type: String, default: null },

    isVerified: { type: Boolean, default: false },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isActive:   { type: Boolean, default: false },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
hospitalSchema.index({ location: '2dsphere' });
hospitalSchema.index({ type: 1 });
hospitalSchema.index({ 'address.city': 1 });
hospitalSchema.index({ status: 1, profileSubmitted: 1 });
hospitalSchema.index({ isVerified: 1, isActive: 1 });
hospitalSchema.index({ linkedDoctors: 1 });
hospitalSchema.index({ averageRating: -1 });
hospitalSchema.index({ emergencyAvailable: 1 });

// ── Hooks ─────────────────────────────────────────────────────────────────────
hospitalSchema.pre('save', function () {
  if (this.isModified('status')) {
    const isAct = this.status === 'active';
    this.isVerified = isAct;
    this.isActive = isAct;
    if (isAct && !this.verifiedAt) {
      this.verifiedAt = new Date();
    }
  }
});

// ── Virtual: full formatted address ────────────────────────────────────────────
hospitalSchema.virtual('fullAddress').get(function () {
  const a = this.address;
  if (!a) return null;
  return [a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(', ');
});

export default mongoose.model('Hospital', hospitalSchema);
