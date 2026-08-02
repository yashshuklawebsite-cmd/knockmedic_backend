import mongoose from 'mongoose';

export const SUPPORT_STATUSES = ['open', 'resolved'];
export const SENDER_TYPES = ['doctor', 'admin'];

// One continuous support thread per doctor (unique doctorId). Auto-created on
// the doctor's first message.
const supportThreadSchema = new mongoose.Schema(
  {
    doctorId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, unique: true },
    doctorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // for socket/notify targeting
    doctorName: { type: String, trim: true }, // snapshot for the admin inbox list

    status: { type: String, enum: SUPPORT_STATUSES, default: 'open', index: true },
    lastMessageAt: { type: Date, default: Date.now },
    lastMessagePreview: { type: String, default: '' },

    unreadCountForDoctor: { type: Number, default: 0 },
    unreadCountForAdmin:  { type: Number, default: 0 },
  },
  { timestamps: true }
);
supportThreadSchema.index({ lastMessageAt: -1 });

const attachmentSchema = new mongoose.Schema(
  { url: { type: String, required: true }, name: { type: String, default: null } },
  { _id: false }
);

const supportMessageSchema = new mongoose.Schema(
  {
    threadId:   { type: mongoose.Schema.Types.ObjectId, ref: 'SupportThread', required: true, index: true },
    senderId:   { type: mongoose.Schema.Types.ObjectId, default: null }, // User id of sender
    senderType: { type: String, enum: SENDER_TYPES, required: true },
    message:    { type: String, trim: true, maxlength: 4000 },
    attachments:{ type: [attachmentSchema], default: [] },
    readAt:     { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
supportMessageSchema.index({ threadId: 1, createdAt: 1 });

export const SupportThread = mongoose.model('SupportThread', supportThreadSchema);
export const SupportMessage = mongoose.model('SupportMessage', supportMessageSchema);
