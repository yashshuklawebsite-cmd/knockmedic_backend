import mongoose from 'mongoose';

/**
 * Transient store for a lab owner's in-progress web onboarding.
 *
 * The Lab model requires fields (name, phone, ...) that a half-filled form
 * can't satisfy, so we autosave the raw step data here, keyed by the owning
 * User, to support resume-later. Deleted once the Lab doc is created.
 */
const labDraftSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    data: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    lastStep: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export default mongoose.model('LabDraft', labDraftSchema);
