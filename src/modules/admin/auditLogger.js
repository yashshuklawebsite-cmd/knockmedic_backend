import AuditLog from './auditLog.model.js';
import logger from '../../utils/logger.js';

/**
 * Logs a high-value administrative action for auditing and accountability.
 */
export const logAdminAction = async ({
  req,
  action,
  targetType,
  targetId = null,
  details = {},
}) => {
  try {
    const adminId = req.user?._id;
    const adminEmail = req.user?.email || 'admin@knockmedic.com';
    const adminName = req.user?.name || 'KnockMedic Admin';
    const ipAddress = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || null;

    if (!adminId) return;

    await AuditLog.create({
      adminId,
      adminEmail,
      adminName,
      action,
      targetType,
      targetId: String(targetId),
      details,
      ipAddress,
      userAgent,
    });

    logger.info(`[AUDIT] Admin ${adminEmail} performed ${action} on ${targetType}:${targetId}`);
  } catch (err) {
    logger.error(`[AUDIT ERROR] Failed to record audit log: ${err.message}`);
  }
};
