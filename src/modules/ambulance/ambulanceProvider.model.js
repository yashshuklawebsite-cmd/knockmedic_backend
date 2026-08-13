import mongoose from 'mongoose';

export const AMBULANCE_TYPES = [
  'Basic Life Support', 'Advanced Life Support', 'ICU', 'Patient Transport', 'Neonatal',
];

const ambulanceProviderSchema = new mongoose.Schema(
  {
    name:          { type: String, required: true, trim: true }, // service / company
    vehicleNumber: { type: String, required: true, unique: true },
    type:          { type: String, enum: AMBULANCE_TYPES, default: 'Basic Life Support' },

    hospitalId:    { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null, index: true },
    driverName:  { type: String, required: true },
    driverPhone: { type: String, required: true },
    dispatchPhone: { type: String, default: null },

    city: { type: String },
    location: {
      type:        { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [0, 0] }, // [lng, lat]
    },

    equipment: [{ type: String }], // Oxygen, Ventilator, Defibrillator...
    baseFare:  { type: Number, default: 500 },
    perKmRate: { type: Number, default: 25 },
    rating:    { type: Number, default: 0 },

    registrationNumber: { type: String, unique: true, sparse: true }, // AMB-SEED-###
    isAvailable: { type: Boolean, default: true },
    isActive:    { type: Boolean, default: true },
  },
  { timestamps: true }
);

ambulanceProviderSchema.index({ location: '2dsphere' });
ambulanceProviderSchema.index({ isAvailable: 1, isActive: 1 });
ambulanceProviderSchema.index({ city: 1 });

export default mongoose.model('AmbulanceProvider', ambulanceProviderSchema);
