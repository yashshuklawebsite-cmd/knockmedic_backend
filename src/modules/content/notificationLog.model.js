import mongoose from 'mongoose';

const notificationLogSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    body: { type: String, required: true },
    target: { type: String, default: 'all' },
    recipientCount: { type: Number, default: 0 },
    successCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    totalTargetedCount: { type: Number, default: 0 },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    sentByName: { type: String, default: 'Admin' },
    status: {
      type: String,
      enum: ['sent', 'partial_failure', 'failed', 'no_tokens'],
      default: 'sent',
    },
    metadata: { type: Object, default: {} },
  },
  { timestamps: true }
);

notificationLogSchema.index({ createdAt: -1 });

export default mongoose.model('NotificationLog', notificationLogSchema);
