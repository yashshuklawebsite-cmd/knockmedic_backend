import mongoose from 'mongoose';

const hospitalDoctorInviteSchema = new mongoose.Schema(
  {
    hospitalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Hospital',
      required: true,
      index: true,
    },
    name: {
      type: String,
      trim: true,
      required: true,
    },
    phone: {
      type: String,
      trim: true,
      required: true,
    },
    email: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
    },
    specialization: {
      type: String,
      trim: true,
      default: 'General Physician',
    },
    inviteCode: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'cancelled'],
      default: 'pending',
      index: true,
    },
  },
  { timestamps: true }
);

hospitalDoctorInviteSchema.index({ hospitalId: 1, phone: 1 });

export default mongoose.model('HospitalDoctorInvite', hospitalDoctorInviteSchema);
