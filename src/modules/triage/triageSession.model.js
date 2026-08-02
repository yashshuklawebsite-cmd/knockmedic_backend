import mongoose from 'mongoose';

export const TRIAGE_STATUSES = ['active', 'completed', 'emergency'];
export const SEVERITIES = ['low', 'medium', 'emergency'];

const messageSchema = new mongoose.Schema(
  { role: { type: String, enum: ['user', 'assistant'], required: true }, text: { type: String, required: true } },
  { _id: false, timestamps: { createdAt: 'at', updatedAt: false } }
);

const triageSessionSchema = new mongoose.Schema(
  {
    userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    language: { type: String, default: 'auto' },
    messages: { type: [messageSchema], default: [] },

    severity:             { type: String, enum: SEVERITIES, default: null },
    specialistRecommended:{ type: String, default: null },
    reasoning:            { type: String, default: '' },
    suggestedQuestions:   [{ type: String }],

    status: { type: String, enum: TRIAGE_STATUSES, default: 'active' },
  },
  { timestamps: true }
);

triageSessionSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('TriageSession', triageSessionSchema);
