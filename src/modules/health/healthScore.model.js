import mongoose from 'mongoose';

const healthScoreSchema = new mongoose.Schema(
  {
    userId:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    score:   { type: Number, required: true },
    band:    { type: String },
    bmi:     { type: Number, default: null },
    age:     { type: Number, default: null },
    factors: { type: mongoose.Schema.Types.Mixed, default: [] },
  },
  { timestamps: true }
);

healthScoreSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('HealthScore', healthScoreSchema);
