import mongoose from 'mongoose';

export const EMERGENCY_TYPES = ['Medical', 'Accident', 'Cardiac', 'Pregnancy', 'Trauma', 'Other'];
export const REQUEST_STATUSES = [
  'pending',
  'sent_to_hospitals',
  'searching',
  'accepted',
  'assigned',
  'dispatched',
  'en-route',
  'arrived',
  'completed',
  'cancelled',
  'expired',
];

const geoPoint = {
  type:        { type: String, enum: ['Point'], default: 'Point' },
  coordinates: { type: [Number], required: true }, // [lng, lat]
};

const notifiedHospitalSchema = new mongoose.Schema(
  {
    hospitalId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true },
    hospitalName:   { type: String },
    notifiedAt:     { type: Date, default: Date.now },
    status:         { type: String, enum: ['pending', 'accepted', 'declined', 'expired'], default: 'pending' },
    distanceMeters: { type: Number, default: 0 },
    expiresAt:      { type: Date },
  },
  { _id: false }
);

const ambulanceRequestSchema = new mongoose.Schema(
  {
    userId:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'AmbulanceProvider' },

    // Hospital SOS routing fields
    acceptedHospitalId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null, index: true },
    acceptedHospitalName: { type: String, default: null },
    acceptedAmbulanceId:  { type: mongoose.Schema.Types.ObjectId, ref: 'AmbulanceProvider', default: null },
    acceptedAt:           { type: Date, default: null },
    acceptedByStaffId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    notifiedHospitals:    [notifiedHospitalSchema],
    expiresAt:            { type: Date, default: null },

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

    status: { type: String, enum: REQUEST_STATUSES, default: 'sent_to_hospitals' },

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
ambulanceRequestSchema.index({ acceptedHospitalId: 1, status: 1 });
ambulanceRequestSchema.index({ 'notifiedHospitals.hospitalId': 1, 'notifiedHospitals.status': 1 });
ambulanceRequestSchema.index({ status: 1 });

export default mongoose.model('AmbulanceRequest', ambulanceRequestSchema);
