import Doctor from '../doctor/doctor.model.js';
import Hospital from '../hospital/hospital.model.js';
import { emitToUser } from '../../config/socket.js';
import { notify } from '../notification/notification.service.js';
import logger from '../../utils/logger.js';

/**
 * Push an appointment change to the owning doctor's, patient's, and affiliated hospital's socket room
 * so open lists update live. If `providerMessage` is given, also create persistent in-app notifications (bell).
 */
export const notifyAppointmentChanged = async (appt, type, providerMessage) => {
  if (!appt) return;
  try {
    const payload = {
      type,
      appointmentId: String(appt._id),
      status: appt.status,
      scheduledAt: appt.scheduledAt,
    };
    const doctor = await Doctor.findById(appt.doctorId).select('name userId hospitalAffiliations').lean();
    if (doctor?.userId) {
      emitToUser(doctor.userId, 'appointment:changed', payload);
      if (providerMessage) {
        notify({
          userId: doctor.userId,
          title: providerMessage.title,
          body: providerMessage.body || '',
          type: 'appointment',
          relatedId: appt._id,
          relatedModel: 'Appointment',
          data: { kind: 'appointment', appointmentId: String(appt._id) },
        });
      }
    }

    // Also notify affiliated hospital(s)
    const hospitalAffiliationIds = (doctor?.hospitalAffiliations || [])
      .filter((a) => a.status !== 'inactive')
      .map((a) => a.hospitalId);

    const hospitals = await Hospital.find({
      $or: [
        { _id: { $in: hospitalAffiliationIds } },
        { linkedDoctors: appt.doctorId },
      ],
    }).select('userId name').lean();

    for (const h of hospitals) {
      if (h.userId) {
        emitToUser(h.userId, 'appointment:changed', payload);
        if (providerMessage) {
          notify({
            userId: h.userId,
            title: providerMessage.title || 'New Appointment Scheduled',
            body: providerMessage.body || `Dr. ${doctor?.name || appt.doctorName || 'Doctor'} has an appointment on ${appt.dateKey || ''} at ${appt.startTime || ''}.`,
            type: 'new_appointment',
            relatedId: appt._id,
            relatedModel: 'Appointment',
            data: { kind: 'new_appointment', appointmentId: String(appt._id), doctorId: String(appt.doctorId) },
          });
        }
      }
    }

    if (appt.userId) emitToUser(appt.userId, 'appointment:changed', payload);
  } catch (err) {
    logger.warn(`notifyAppointmentChanged failed: ${err.message}`);
  }
};
