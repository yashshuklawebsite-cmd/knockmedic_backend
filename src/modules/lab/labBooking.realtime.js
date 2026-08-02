import Lab from './lab.model.js';
import { emitToUser } from '../../config/socket.js';
import { notify } from '../notification/notification.service.js';
import logger from '../../utils/logger.js';

/**
 * Push a booking change to the owning lab's (and patient's) socket room. If
 * `providerMessage` is given, also create a persistent in-app notification for
 * the lab owner (bell). Best-effort.
 */
export const notifyBookingChanged = async (booking, type, providerMessage) => {
  if (!booking) return;
  try {
    const payload = {
      type,
      bookingId: String(booking._id),
      status: booking.status,
      scheduledDate: booking.scheduledDate,
    };
    const lab = await Lab.findById(booking.labId).select('userId').lean();
    if (lab?.userId) {
      emitToUser(lab.userId, 'booking:changed', payload);
      if (providerMessage) {
        notify({
          userId: lab.userId,
          title: providerMessage.title,
          body: providerMessage.body || '',
          type: 'lab',
          relatedId: booking._id,
          relatedModel: 'LabBooking',
          data: { kind: 'booking', bookingId: String(booking._id) },
        });
      }
    }
    if (booking.userId) emitToUser(booking.userId, 'booking:changed', payload);
  } catch (err) {
    logger.warn(`notifyBookingChanged failed: ${err.message}`);
  }
};
