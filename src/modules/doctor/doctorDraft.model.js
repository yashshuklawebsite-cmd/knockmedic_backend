import mongoose from 'mongoose';

/**
 * Transient store for a doctor's in-progress web onboarding.
 *
 * The Doctor model requires several fields (name, specialization,
 * medicalRegistrationNumber, ...), so a half-filled onboarding cannot be saved
 * as a partial Doctor doc. Instead we autosave the raw step data here, keyed by
 * the owning User, so a doctor who abandons mid-form and returns can resume.
 *
 * On successful completion the matching Doctor doc is created and this draft is
 * deleted. One draft per user (unique userId).
 */
const doctorDraftSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    // Free-form snapshot of the form state (step values + uploaded Cloudinary URLs).
    data: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    lastStep: { type: Number, default: 0 }, // which step the doctor was on
  },
  { timestamps: true }
);

export default mongoose.model('DoctorDraft', doctorDraftSchema);
