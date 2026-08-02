import mongoose from 'mongoose';

export const CONSULT_TYPES    = ['chat', 'audio', 'emergency'];
export const CONSULT_STATUSES = ['pending', 'active', 'completed', 'cancelled'];
export const PAY_STATUSES     = ['pending', 'paid', 'refunded', 'failed'];

// A single chat message, embedded in the consultation.
const messageSchema = new mongoose.Schema(
  {
    senderRole: { type: String, enum: ['patient', 'doctor', 'system'], required: true },
    senderId:   { type: mongoose.Schema.Types.ObjectId, default: null },
    text:       { type: String, trim: true, maxlength: 2000 },
    attachment: {
      url:  { type: String, default: null },
      kind: { type: String, default: null }, // image | file | prescription | voice
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const consultationSchema = new mongoose.Schema(
  {
    userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },

    // Snapshots so history stays accurate if the doctor edits their profile.
    doctorName:           { type: String },
    doctorSpecialization: { type: String },
    doctorPhoto:          { type: String, default: null },

    type: { type: String, enum: CONSULT_TYPES, required: true },
    fee:  { type: Number, required: true, min: 0 },

    scheduledDate: { type: Date, default: null }, // calendar day (null for emergency)
    scheduledSlot: { type: String, default: null }, // display label e.g. "10:30 AM"
    scheduledAt:   { type: Date, default: null }, // exact UTC start instant (date + slot)

    // Reminder scheduling (Agenda-backed, survives restarts).
    reminderSent:  { type: Boolean, default: false },
    reminderJobId: { type: String, default: null },

    patient: {
      name:  { type: String },
      phone: { type: String },
    },

    status:        { type: String, enum: CONSULT_STATUSES, default: 'pending' },
    paymentStatus: { type: String, enum: PAY_STATUSES, default: 'pending' },

    messages: { type: [messageSchema], default: [] },

    startedAt:   { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

consultationSchema.index({ userId: 1, createdAt: -1 });
consultationSchema.index({ doctorId: 1 });
consultationSchema.index({ userId: 1, status: 1 });

export default mongoose.model('Consultation', consultationSchema);
