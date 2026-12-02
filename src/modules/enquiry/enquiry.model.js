import mongoose from 'mongoose';

export const ENQUIRY_STATUSES = ['pending', 'in_progress', 'contacted', 'resolved', 'cancelled'];
export const ENQUIRY_CATEGORIES = ['doctor', 'lab', 'emergency', 'general'];

const patientEnquirySchema = new mongoose.Schema(
  {
    referenceId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    category: {
      type: String,
      enum: ENQUIRY_CATEGORIES,
      default: 'doctor',
      index: true,
    },
    enquiry: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    status: {
      type: String,
      enum: ENQUIRY_STATUSES,
      default: 'pending',
      index: true,
    },
    notes: {
      type: String,
      default: '',
      trim: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    contactedAt: {
      type: Date,
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    metadata: {
      ip: String,
      userAgent: String,
      source: { type: String, default: 'landing_popup' },
    },
  },
  { timestamps: true }
);

patientEnquirySchema.index({ createdAt: -1 });

export const PatientEnquiry = mongoose.model('PatientEnquiry', patientEnquirySchema);
export default PatientEnquiry;
