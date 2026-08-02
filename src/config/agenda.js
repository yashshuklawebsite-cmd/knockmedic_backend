import Agenda from 'agenda';
import config from './index.js';
import logger from '../utils/logger.js';
import Consultation from '../modules/consultation/consultation.model.js';
import Doctor from '../modules/doctor/doctor.model.js';
import { notify } from '../modules/notification/notification.service.js';

let agenda = null;
const JOB = 'consultation:reminder';
const LEAD_MS = 5 * 60 * 1000; // remind 5 minutes before the slot

// The screen a tapped notification should deep-link into.
const screenFor = (type) => (type === 'chat' ? 'ChatConsult' : 'AudioCallConsult');

// Start Agenda on the existing Mongo connection (jobs persist across restarts).
export const startAgenda = async () => {
  agenda = new Agenda({ db: { address: config.mongoUri, collection: 'agendaJobs' }, processEvery: '20 seconds' });

  agenda.define(JOB, async (job) => {
    const { consultationId } = job.attrs.data || {};
    if (!consultationId) return;

    const c = await Consultation.findById(consultationId).lean();
    if (!c) return;
    if (c.status === 'cancelled' || c.status === 'completed') return; // cancelled/finished
    if (c.reminderSent) return; // idempotent

    const startsAt = c.scheduledAt ? new Date(c.scheduledAt).getTime() : Date.now();
    // If the whole slot is long gone (>15 min), skip silently.
    if (startsAt < Date.now() - 15 * 60 * 1000) return;

    const minsLeft = Math.max(0, Math.round((startsAt - Date.now()) / 60000));
    const soon = minsLeft > 0;
    const data = { screen: screenFor(c.type), consultationId: String(c._id), type: c.type };

    // Patient reminder
    notify({
      userId: c.userId,
      title: soon ? 'Consultation starting soon' : 'Consultation is starting',
      body: soon
        ? `Your ${c.type} consultation with ${c.doctorName || 'your doctor'} starts in ${minsLeft} minute${minsLeft === 1 ? '' : 's'} — tap to join.`
        : `Your ${c.type} consultation with ${c.doctorName || 'your doctor'} is starting now — tap to join.`,
      type: 'appointment', data, relatedId: c._id, relatedModel: 'Consultation',
    });

    // Doctor reminder (best effort — doctors have a linked user account).
    try {
      const doc = await Doctor.findById(c.doctorId).select('userId').lean();
      if (doc?.userId) {
        notify({
          userId: doc.userId,
          title: soon ? 'Patient consultation soon' : 'Patient consultation starting',
          body: soon
            ? `Your ${c.type} consultation with ${c.patient?.name || 'a patient'} starts in ${minsLeft} minute${minsLeft === 1 ? '' : 's'} — tap to join.`
            : `Your ${c.type} consultation with ${c.patient?.name || 'a patient'} is starting now — tap to join.`,
          type: 'appointment', data, relatedId: c._id, relatedModel: 'Consultation',
        });
      }
    } catch { /* ignore doctor-side failures */ }

    await Consultation.updateOne({ _id: c._id }, { reminderSent: true });
  });

  await agenda.start();
  logger.info('Agenda job scheduler started');
  return agenda;
};

export const getAgenda = () => agenda;
export const stopAgenda = async () => { try { if (agenda) await agenda.stop(); } catch { /* ignore */ } };

/**
 * Schedule (or reschedule) the 5-minutes-before reminder for a consultation.
 * Safe to call repeatedly — it cancels any existing reminder first.
 */
export const scheduleConsultationReminder = async (consultation) => {
  try {
    if (!agenda || !consultation?.scheduledAt) return;
    const id = String(consultation._id);
    const startMs = new Date(consultation.scheduledAt).getTime();
    if (Number.isNaN(startMs)) return;

    // Reschedule-safe: drop any existing reminder for this consultation.
    await agenda.cancel({ name: JOB, 'data.consultationId': id });

    // Slot already well in the past → nothing to remind.
    if (startMs < Date.now() - 60 * 1000) return;

    // Fire 5 min before; if that moment already passed, fire almost immediately.
    const remindMs = startMs - LEAD_MS;
    const when = remindMs > Date.now() ? new Date(remindMs) : new Date(Date.now() + 3000);

    const job = await agenda.schedule(when, JOB, { consultationId: id });
    await Consultation.updateOne({ _id: consultation._id }, { reminderJobId: String(job.attrs._id), reminderSent: false });
  } catch (e) {
    logger.warn(`Failed to schedule consultation reminder: ${e.message}`);
  }
};

export const cancelConsultationReminder = async (consultationId) => {
  try { if (agenda) await agenda.cancel({ name: JOB, 'data.consultationId': String(consultationId) }); }
  catch (e) { logger.warn(`Failed to cancel consultation reminder: ${e.message}`); }
};
