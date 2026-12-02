import mongoose from 'mongoose';

export const CONSULTATION_MODES = ['clinic', 'video', 'emergency'];
// 'pending_payment' = a temporary hold while the user is paying. It is NOT a
// confirmed booking; it converts to 'booked' only after payment succeeds, or is
// released ('expired'/'cancelled') on cancel/failure/timeout so the slot frees.
export const APPOINTMENT_STATUSES = ['pending_payment', 'booked', 'confirmed', 'arrived', 'in-consultation', 'completed', 'cancelled', 'no-show', 'expired'];
// Statuses that count as a confirmed, paid booking (shown in upcoming lists).
export const ACTIVE_STATUSES = ['booked', 'confirmed', 'arrived', 'in-consultation'];
// Statuses that occupy a slot (block others). A live hold occupies it too, but
// only until holdExpiresAt passes — see the controller's slot/conflict logic.
export const OCCUPYING_STATUSES = ['pending_payment', 'booked', 'confirmed', 'arrived', 'in-consultation'];

const appointmentSchema = new mongoose.Schema(
  {
    userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    referralId:          { type: mongoose.Schema.Types.ObjectId, ref: 'Referral', default: null },
    referredByDoctorId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null },
    referredByDoctorName:{ type: String, default: null }, // denormalized for the "Referred by" tag
    hospitalId:          { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null, index: true },
    createdByStaffId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    source:              { type: String, enum: ['app', 'walk-in'], default: 'app', index: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },

    // Snapshot of the doctor (history stays stable)
    doctorName:     { type: String },
    specialization: { type: String },
    doctorPhoto:    { type: String },
    clinicName:     { type: String },

    date:        { type: Date, required: true },   // start of the appointment day
    dateKey:     { type: String, required: true }, // 'YYYY-MM-DD' (TZ-safe equality)
    startTime:   { type: String, required: true }, // 'HH:MM'
    endTime:     { type: String, required: true },
    scheduledAt: { type: Date, required: true },   // date + startTime (for upcoming/sort)

    consultationMode: { type: String, enum: CONSULTATION_MODES, default: 'clinic' },
    reason:  { type: String, maxlength: 500 },

    patient: {
      name:   { type: String },
      age:    { type: Number },
      gender: { type: String, enum: ['male', 'female', 'other'] },
      phone:  { type: String },
    },

    fee:           { type: Number, default: 0 },
    paymentMethod: { type: String, enum: ['online', 'cash_on_clinic'], default: 'online' },
    paymentStatus: { type: String, enum: ['pending', 'pending_cash', 'paid', 'refunded'], default: 'pending' },

    status: { type: String, enum: APPOINTMENT_STATUSES, default: 'booked' },

    // Slot reservation control. `holdsSlot` is true whenever this record should
    // block the slot for others (a live payment hold, or a confirmed booking).
    // It is set false the moment the slot is released, which frees the unique
    // index below so anyone else can book. `holdExpiresAt` is the deadline for a
    // pending-payment hold — past it the hold is treated as released.
    holdsSlot:     { type: Boolean, default: true },
    holdExpiresAt: { type: Date, default: null },

    rescheduledFrom: {
      dateKey:   { type: String },
      startTime: { type: String },
      at:        { type: Date },
    },
    cancellation: {
      reason: { type: String },
      by:     { type: String, enum: ['user', 'doctor', 'system'] },
      at:     { type: Date },
    },

    // AI triage summary captured at booking (so the doctor sees it pre-consult)
    triage: {
      sessionId:             { type: mongoose.Schema.Types.ObjectId, ref: 'TriageSession' },
      severity:              { type: String },
      recommendedSpecialist: { type: String },
      summary:               { type: String },
    },
  },
  { timestamps: true }
);

appointmentSchema.index({ userId: 1, scheduledAt: -1 });
appointmentSchema.index({ doctorId: 1, dateKey: 1, startTime: 1 });

// DB-level double-booking guard: at most one slot-holding record per
// doctor/date/slot. This covers both live payment holds and confirmed bookings
// (both carry holdsSlot:true). Releasing a slot sets holdsSlot:false, which
// removes it from this index and lets someone else book.
appointmentSchema.index(
  { doctorId: 1, dateKey: 1, startTime: 1 },
  { unique: true, partialFilterExpression: { holdsSlot: true } }
);

export default mongoose.model('Appointment', appointmentSchema);
