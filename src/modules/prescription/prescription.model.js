import mongoose from 'mongoose';

export const PRESCRIPTION_SOURCES = ['manual', 'uploaded', 'appointment'];

const medicineSchema = new mongoose.Schema(
  {
    name:         { type: String, required: true, trim: true },
    dosage:       { type: String, trim: true },   // e.g. "500 mg"
    frequency:    { type: String, trim: true },   // e.g. "1-0-1"
    duration:     { type: String, trim: true },   // e.g. "5 days"
    instructions: { type: String, trim: true },   // e.g. "After food"
  },
  { _id: false }
);

const prescriptionSchema = new mongoose.Schema(
  {
    userId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
    doctorId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null },

    doctorName:     { type: String, required: true, trim: true },
    specialization: { type: String, trim: true },

    patient: {
      name:   { type: String },
      age:    { type: Number },
      gender: { type: String, enum: ['male', 'female', 'other'] },
    },

    date:        { type: Date, default: Date.now },
    diagnosis:   { type: String, maxlength: 500 },
    medicines:   { type: [medicineSchema], default: [] },
    advice:      { type: String, maxlength: 1000 },
    followUpDate:{ type: Date, default: null },

    // Optional uploaded scan (Cloudinary)
    file: {
      url:          { type: String },
      publicId:     { type: String },
      resourceType: { type: String, enum: ['image', 'raw'] },
      format:       { type: String },
      sizeBytes:    { type: Number },
    },

    source: { type: String, enum: PRESCRIPTION_SOURCES, default: 'manual' },
  },
  { timestamps: true }
);

prescriptionSchema.index({ userId: 1, date: -1 });
prescriptionSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('Prescription', prescriptionSchema);
