import mongoose from 'mongoose';

const changeEntrySchema = new mongoose.Schema(
  {
    field:    { type: String, required: true },
    oldValue: { type: mongoose.Schema.Types.Mixed, default: null },
    newValue: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false }
);

const bedChangeLogSchema = new mongoose.Schema(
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
    changedBy: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    changedByName: {
      type:    String,
      default: 'Hospital Admin',
    },
    action: {
      type: String,
      enum: ['create', 'update', 'delete', 'assign', 'release'],
      required: true,
    },
    changes: [changeEntrySchema],
  },
  { timestamps: true }
);

// ── Indexes ───────────────────────────────────────────────────────────────────
bedChangeLogSchema.index({ hospitalId: 1, createdAt: -1 });
bedChangeLogSchema.index({ wardId: 1 });

export default mongoose.model('BedChangeLog', bedChangeLogSchema);
