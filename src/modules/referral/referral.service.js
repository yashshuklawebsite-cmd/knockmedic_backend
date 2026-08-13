import Referral from './referral.model.js';
import WalletLedger from '../doctor/walletLedger.model.js';
import Doctor from '../doctor/doctor.model.js';
import Hospital from '../hospital/hospital.model.js';
import { ApiError } from '../../utils/apiError.js';
import { notify } from '../notification/notification.service.js';
import config from '../../config/index.js';
import logger from '../../utils/logger.js';

const R = config.referral;
const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

// Resolve an active, verified KnockMedic doctor by id (enforced at query level).
const activeDoctor = async (id) => Doctor.findOne({ _id: id, isVerified: true, isActive: true }).lean();

// Lazily flip stale pending/accepted referrals to 'expired' (no credit).
export const expireStale = async (filter = {}) => {
  await Referral.updateMany(
    { ...filter, status: { $in: ['pending', 'accepted'] }, expiresAt: { $lte: new Date() } },
    { $set: { status: 'expired' } }
  );
};

// ── Create a referral (doctor -> doctor / hospital) with fraud guards ─────────
export const createReferral = async (fromDoctor, body) => {
  const { targetType = 'doctor', targetId, targetName, userId, appointmentId, patient, note, attachments } = body;
  const expiresAt = new Date(Date.now() + R.expiryDays * 24 * 60 * 60 * 1000);

  // Hospital referrals
  if (targetType !== 'doctor') {
    const referral = await Referral.create({
      userId,
      appointmentId: appointmentId || null,
      fromDoctorId: fromDoctor._id,
      fromDoctorName: fromDoctor.name,
      patient: patient || {},
      targetType,
      targetId,
      targetName,
      note,
      attachments: attachments || [],
      status: 'pending',
      expiresAt,
    });

    if (targetType === 'hospital' && targetId) {
      const hospital = await Hospital.findById(targetId).select('userId name').lean();
      if (hospital?.userId) {
        notify({
          userId: hospital.userId,
          title: 'New incoming referral',
          body: `Dr. ${fromDoctor.name} referred ${patient?.name || 'a patient'} to ${hospital.name || 'your facility'}.`,
          type: 'new_referral',
          relatedId: referral._id,
          relatedModel: 'Referral',
          data: { kind: 'new_referral', referralId: String(referral._id), hospitalId: String(targetId) },
        });
      }
    }

    return referral;
  }

  if (String(targetId) === String(fromDoctor._id)) {
    throw ApiError.badRequest('You cannot refer a patient to yourself.');
  }

  const target = await activeDoctor(targetId);
  if (!target) throw ApiError.badRequest('The selected doctor is not an active, verified KnockMedic account.');

  // Rate caps.
  const [today, week] = await Promise.all([
    Referral.countDocuments({ fromDoctorId: fromDoctor._id, createdAt: { $gte: daysAgo(1) } }),
    Referral.countDocuments({ fromDoctorId: fromDoctor._id, createdAt: { $gte: daysAgo(7) } }),
  ]);
  if (today >= R.dailyCap) throw ApiError.badRequest(`Daily referral limit reached (${R.dailyCap}). Please try again tomorrow.`);
  if (week >= R.weeklyCap) throw ApiError.badRequest(`Weekly referral limit reached (${R.weeklyCap}).`);

  // Reciprocal / circular pattern between this doctor-pair — flag, never block.
  const pairCount = await Referral.countDocuments({
    createdAt: { $gte: daysAgo(R.reciprocalWindowDays) },
    $or: [
      { fromDoctorId: fromDoctor._id, targetId },
      { fromDoctorId: targetId, targetId: fromDoctor._id },
    ],
  });
  const flagged = pairCount >= R.reciprocalThreshold;

  const referral = await Referral.create({
    userId,
    appointmentId: appointmentId || null,
    fromDoctorId: fromDoctor._id,
    fromDoctorName: fromDoctor.name,
    patient: patient || {},
    targetType: 'doctor',
    targetId,
    targetName: targetName || target.name,
    note,
    attachments: attachments || [],
    status: 'pending',
    expiresAt,
    flagged,
    flagReason: flagged ? 'reciprocal_volume' : null,
  });

  // Notify the referred doctor immediately (before any visit).
  if (target.userId) {
    notify({
      userId: target.userId,
      title: 'New patient referral',
      body: `Dr. ${fromDoctor.name} referred ${patient?.name || 'a patient'} to you.`,
      type: 'general',
      relatedId: referral._id,
      relatedModel: 'Referral',
      data: { kind: 'referral_received', referralId: String(referral._id) },
    });
  }

  // Also notify affiliated hospital(s)
  const affiliatedHospitalIds = (target.hospitalAffiliations || [])
    .filter((a) => a.status !== 'inactive')
    .map((a) => a.hospitalId);

  const hospitals = await Hospital.find({
    $or: [
      { _id: { $in: affiliatedHospitalIds } },
      { linkedDoctors: target._id },
    ],
  }).select('userId name').lean();

  for (const h of hospitals) {
    if (h.userId) {
      notify({
        userId: h.userId,
        title: 'New patient referral for affiliated doctor',
        body: `Dr. ${fromDoctor.name} referred ${patient?.name || 'a patient'} to Dr. ${target.name}.`,
        type: 'new_referral',
        relatedId: referral._id,
        relatedModel: 'Referral',
        data: { kind: 'new_referral', referralId: String(referral._id), doctorId: String(target._id) },
      });
    }
  }

  return referral;
};

// ── Typeahead: active, verified KnockMedic doctors, excluding self ────────────
export const searchTargets = async (fromDoctorId, q) => {
  const rx = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
  const filter = { isVerified: true, isActive: true, _id: { $ne: fromDoctorId } };
  if (rx) filter.$or = [{ name: rx }, { specialization: rx }, { clinicName: rx }];
  const doctors = await Doctor.find(filter)
    .select('name specialization profilePhoto clinicName averageRating')
    .sort({ averageRating: -1 }).limit(10).lean();
  return doctors.map((d) => ({
    id: d._id, type: 'doctor', name: d.name, specialization: d.specialization,
    photo: d.profilePhoto, clinicName: d.clinicName, verified: true,
  }));
};

// ── Received doctor acknowledges (no wallet impact) ──────────────────────────
export const respondToReferral = async (referralId, myDoctorId, action) => {
  const referral = await Referral.findOne({ _id: referralId, targetType: 'doctor', targetId: myDoctorId });
  if (!referral) throw ApiError.notFound('Referral not found');
  if (referral.status !== 'pending') throw ApiError.badRequest(`This referral is already '${referral.status}'.`);
  referral.status = action === 'accept' ? 'accepted' : 'declined';
  referral.respondedAt = new Date();
  await referral.save();
  return referral;
};

// ── Completion hook (called from the trusted appointment-completion event) ────
export const onVisitCompleted = async (appointment) => {
  try {
    const referral = await Referral.findOne({
      targetType: 'doctor',
      targetId: appointment.doctorId,
      userId: appointment.userId,
      status: { $in: ['pending', 'accepted'] },
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: 1 });
    if (!referral) return;

    // Credit the referrer — a WalletLedger entry, settled, referencing the referral.
    const credit = await WalletLedger.create({
      doctorId: referral.fromDoctorId,
      amount: R.creditAmount,
      type: 'referral_credit',
      referenceId: referral._id,
      referenceModel: 'Referral',
      status: 'settled',
      settledAt: new Date(),
      note: `Referral credit — ${referral.patient?.name || 'patient'} completed a visit`,
    });

    referral.status = 'visit_completed';
    referral.visitCompletedAt = new Date();
    referral.walletCreditId = credit._id;
    await referral.save();

    // Stamp the fulfilling appointment for received-side context.
    appointment.referralId = referral._id;
    appointment.referredByDoctorId = referral.fromDoctorId;
    appointment.referredByDoctorName = referral.fromDoctorName || null;
    await appointment.save();

    const from = await Doctor.findById(referral.fromDoctorId).select('userId name').lean();
    if (from?.userId) {
      notify({
        userId: from.userId,
        title: 'Referral credit earned',
        body: `You earned ₹${R.creditAmount} — your referred patient completed their visit.`,
        type: 'payment',
        relatedId: referral._id,
        relatedModel: 'Referral',
        data: { kind: 'referral_credit', referralId: String(referral._id) },
      });
    }
  } catch (err) {
    logger.warn(`onVisitCompleted referral credit failed: ${err.message}`);
  }
};

// ── Wallet fold-in: settled/pending referral credits for a doctor ────────────
export const referralCreditsFor = async (doctorId) => {
  const agg = await WalletLedger.aggregate([
    { $match: { doctorId, type: 'referral_credit', status: { $ne: 'reversed' } } },
    { $group: { _id: '$status', total: { $sum: '$amount' } } },
  ]);
  const by = Object.fromEntries(agg.map((r) => [r._id, r.total]));
  return { settled: by.settled || 0, pending: by.pending || 0 };
};

// ── Admin: reverse a credit (never hard-delete) ──────────────────────────────
export const reverseCredit = async (referralId, adminId, reason) => {
  const referral = await Referral.findById(referralId);
  if (!referral) throw ApiError.notFound('Referral not found');
  if (!referral.walletCreditId) throw ApiError.badRequest('This referral has no credit to reverse.');
  const ledger = await WalletLedger.findById(referral.walletCreditId);
  if (ledger && ledger.status !== 'reversed') {
    ledger.status = 'reversed';
    ledger.reversedAt = new Date();
    ledger.reversedReason = reason || 'Reversed by admin';
    await ledger.save();
  }
  referral.flagged = true;
  referral.flagReason = `credit_reversed:${reason || 'admin'}`;
  await referral.save();
  return { referral, ledger };
};
