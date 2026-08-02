import mongoose from 'mongoose';

export const EMERGENCY_TYPES = ['Medical', 'Accident', 'Cardiac', 'Pregnancy', 'Trauma', 'Other'];
export const REQUEST_STATUSES = ['searching', 'assigned', 'en-route', 'arrived', 'completed', 'cancelled'];

const geoPoint = {
  type:        { type: String, enum: ['Point'], default: 'Point' },
  coordinates: { type: [Number], required: true }, // [lng, lat]
};

const ambulanceRequestSchema = new mongoose.Schema(
  {
    userId:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'AmbulanceProvider' },

    // Snapshot of the assigned provider (so history is stable)
    providerName:  { type: String },
    vehicleNumber: { type: String },
    providerType:  { type: String },
    driverName:    { type: String },
    driverPhone:   { type: String },

    pickup: { ...geoPoint, address: { type: String } },
    drop:   { type: { type: String, enum: ['Point'], default: 'Point' }, coordinates: { type: [Number] }, address: { type: String } },

    emergencyType: { type: String, enum: EMERGENCY_TYPES, default: 'Medical' },
    patient: {
      name:  { type: String },
      phone: { type: String },
      notes: { type: String },
    },

    status: { type: String, enum: REQUEST_STATUSES, default: 'searching' },

    estimatedFare:          { type: Number, default: 0 },
    estimatedArrivalSeconds:{ type: Number, default: 0 },

    cancellation: {
      reason:      { type: String },
      cancelledAt: { type: Date },
    },
  },
  { timestamps: true }
);

ambulanceRequestSchema.index({ userId: 1, createdAt: -1 });
ambulanceRequestSchema.index({ providerId: 1 });
ambulanceRequestSchema.index({ status: 1 });

export default mongoose.model('AmbulanceRequest', ambulanceRequestSchema);
