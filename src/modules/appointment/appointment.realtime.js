import Doctor from '../doctor/doctor.model.js';
import { emitToUser } from '../../config/socket.js';
import { notify } from '../notification/notification.service.js';
import logger from '../../utils/logger.js';

/**
 * Push an appointment change to the owning doctor's (and patient's) socket room
 * so open lists update live. If `providerMessage` is given, also create a
 * persistent in-app notification for the doctor (bell). Best-effort.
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
    const doctor = await Doctor.findById(appt.doctorId).select('userId').lean();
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
    if (appt.userId) emitToUser(appt.userId, 'appointment:changed', payload);
  } catch (err) {
    logger.warn(`notifyAppointmentChanged failed: ${err.message}`);
  }
};
