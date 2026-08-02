import mongoose from 'mongoose';

export const VIDEO_STATUSES = ['scheduled', 'active', 'ended'];

const videoSessionSchema = new mongoose.Schema(
  {
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', required: true, unique: true },
    userId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    doctorId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null },
    doctorName:    { type: String },

    provider: { type: String, default: 'jitsi' },
    roomName: { type: String, required: true, unique: true },
    joinUrl:  { type: String, required: true },

    status:    { type: String, enum: VIDEO_STATUSES, default: 'scheduled' },
    startedAt: { type: Date, default: null },
    endedAt:   { type: Date, default: null },
    durationSeconds: { type: Number, default: 0 },
  },
  { timestamps: true }
);

videoSessionSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('VideoSession', videoSessionSchema);
