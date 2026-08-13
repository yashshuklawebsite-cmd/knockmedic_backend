import mongoose from 'mongoose';

export const NOTIFICATION_TYPES = [
  'appointment', 'lab', 'ambulance', 'payment', 'prescription', 'report', 'general', 'system',
  'new_appointment', 'new_referral', 'document_expiry', 'ops_message',
];

const notificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title:  { type: String, required: true, trim: true, maxlength: 150 },
    body:   { type: String, default: '', maxlength: 1000 },
    type:   { type: String, enum: NOTIFICATION_TYPES, default: 'general' },

    // Free-form payload for deep-linking (e.g. { screen: 'AppointmentScreen', id: '...' })
    data:   { type: mongoose.Schema.Types.Mixed, default: {} },

    relatedId:    { type: mongoose.Schema.Types.ObjectId, default: null },
    relatedModel: { type: String, default: null },

    isRead: { type: Boolean, default: false },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, isRead: 1 });

export default mongoose.model('Notification', notificationSchema);
