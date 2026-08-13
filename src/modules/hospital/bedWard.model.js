import mongoose from 'mongoose';

export const WARD_TYPES = [
  'General', 'ICU', 'Private', 'Emergency',
  'Maternity', 'Pediatric', 'Surgical', 'Other',
];

const bedWardSchema = new mongoose.Schema(
  {
    hospitalId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'Hospital',
      required: true,
      index:    true,
    },
    wardType: {
      type:     String,
      enum:     WARD_TYPES,
      required: true,
    },
    totalBeds: {
      type:    Number,
      required: true,
      min:     0,
      default: 0,
    },
    pricePerBed: {
      type:    Number,
      min:     0,
      default: 0,
    },
    available: {
      type:    Number,
      min:     0,
      default: 0,
    },
    occupied: {
      type:    Number,
      min:     0,
      default: 0,
    },
    maintenance: {
      type:    Number,
      min:     0,
      default: 0,
    },
  },
  { timestamps: true }
);

// ── Compound unique: one ward type per hospital ────────────────────────────────
bedWardSchema.index({ hospitalId: 1, wardType: 1 }, { unique: true });

// ── Pre-validate: status counts must never exceed total ────────────────────────
bedWardSchema.pre('validate', function () {
  const sum = (this.available || 0) + (this.occupied || 0) + (this.maintenance || 0);
  if (sum > this.totalBeds) {
    throw new Error(
      `Status counts (available ${this.available} + occupied ${this.occupied} + maintenance ${this.maintenance} = ${sum}) exceed total beds (${this.totalBeds}) for ward "${this.wardType}"`
    );
  }
});

export default mongoose.model('BedWard', bedWardSchema);
