import mongoose from 'mongoose';

const bedAssignmentSchema = new mongoose.Schema(
  {
    hospitalId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'Hospital',
      required: true,
    },
    wardId: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'BedWard',
      required: true,
    },
    wardType: {
      type:    String,
      required: true,
    },

    // ── Patient Info ──────────────────────────────────────────────────────────
    patientId: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null, // null for walk-in patients without an account
    },
    patientName: {
      type:     String,
      required: true,
      trim:     true,
    },
    patientPhone: {
      type:    String,
      trim:    true,
      default: null,
    },
    patientNotes: {
      type:    String,
      trim:    true,
      default: null,
    },

    // ── Assignment Metadata ───────────────────────────────────────────────────
    assignedBy: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    assignedByName: {
      type:    String,
      default: 'Front Desk',
    },
    assignedAt: {
      type:    Date,
      default: Date.now,
    },

    // ── Release / Discharge ───────────────────────────────────────────────────
    releasedAt: {
      type:    Date,
      default: null,
    },
    releaseNotes: {
      type:    String,
      trim:    true,
      default: null,
    },

    status: {
      type:    String,
      enum:    ['active', 'discharged'],
      default: 'active',
    },
  },
  { timestamps: true }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
bedAssignmentSchema.index({ hospitalId: 1, status: 1 });
bedAssignmentSchema.index({ wardId: 1, status: 1 });
bedAssignmentSchema.index({ patientId: 1, hospitalId: 1, status: 1 });

export default mongoose.model('BedAssignment', bedAssignmentSchema);
