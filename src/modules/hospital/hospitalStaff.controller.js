import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import User from '../user/user.model.js';
import Hospital from './hospital.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

/**
 * Generate a random alphanumeric password
 */
const generateSecurePassword = (length = 10) => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%';
  let password = '';
  const randomBytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) {
    password += chars[randomBytes[i] % chars.length];
  }
  return password;
};

/**
 * Generate unique Login ID for Front Desk staff
 */
const generateLoginId = () => {
  const prefix = 'FD';
  const random = crypto.randomBytes(3).toString('hex').toUpperCase();
  const timestamp = Date.now().toString(36).slice(-3).toUpperCase();
  return `${prefix}-${random}${timestamp}`;
};

// ─── POST /api/v1/hospitals/staff/create ──────────────────────────────────────
export const createFrontDeskStaff = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const { name, phone } = req.body;
  if (!name || !name.trim()) {
    throw ApiError.badRequest('Staff member name is required');
  }

  const cleanPhone = phone ? phone.trim() : '';

  // Generate unique credentials
  let loginId = generateLoginId();
  let existingUser = await User.findOne({ loginId });
  while (existingUser) {
    loginId = generateLoginId();
    existingUser = await User.findOne({ loginId });
  }

  const plainPassword = generateSecurePassword(10);
  const hashedPassword = await bcrypt.hash(plainPassword, 10);

  // Create Front Desk User account
  const newUser = await User.create({
    name: name.trim(),
    phone: cleanPhone || undefined,
    role: 'front_desk',
    loginId,
    password: hashedPassword,
    authProvider: 'staff',
    firebaseUid: `staff_${loginId}`,
    isProfileComplete: true,
  });

  // Attach to hospital staff roster
  if (!hospital.staff) {
    hospital.staff = [];
  }

  hospital.staff.push({
    userId: newUser._id,
    name: name.trim(),
    phone: cleanPhone,
    status: 'active',
    addedAt: new Date(),
  });

  await hospital.save();

  return sendSuccess(res, {
    statusCode: 201,
    message: `Front Desk staff account created for ${name.trim()}`,
    data: {
      staffId: newUser._id,
      name: name.trim(),
      phone: cleanPhone,
      loginId,
      plainPassword, // Only returned ONCE upon creation
      status: 'active',
      addedAt: new Date(),
    },
  });
});

// ─── GET /api/v1/hospitals/staff ──────────────────────────────────────────────
export const listStaff = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId })
    .populate('staff.userId', 'name phone loginId lastLogin role createdAt')
    .lean();

  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const staffList = (hospital.staff || []).map((member) => {
    const user = member.userId;
    return {
      _id: member._id,
      userId: user?._id || member.userId,
      name: member.name || user?.name,
      phone: member.phone || user?.phone,
      loginId: user?.loginId || 'N/A',
      status: member.status || 'active',
      addedAt: member.addedAt,
      lastLogin: user?.lastLogin || null,
    };
  });

  return sendSuccess(res, {
    message: 'Staff list retrieved',
    data: { staff: staffList },
  });
});

// ─── PATCH /api/v1/hospitals/staff/:id/status ─────────────────────────────────
export const toggleStaffStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!['active', 'inactive'].includes(status)) {
    throw ApiError.badRequest("Invalid status. Allowed values: 'active', 'inactive'");
  }

  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const staffMember = hospital.staff.find(
    (s) => s._id.toString() === id || s.userId.toString() === id
  );

  if (!staffMember) {
    throw ApiError.notFound('Staff member not found in this hospital roster');
  }

  staffMember.status = status;
  await hospital.save();

  return sendSuccess(res, {
    message: `Staff member status updated to ${status}`,
    data: { staffId: staffMember.userId, status },
  });
});

// ─── PATCH /api/v1/hospitals/staff/:id/reset-password ─────────────────────────
export const resetStaffPassword = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const userId = req.user._id;
  const hospital = await Hospital.findOne({ userId });
  if (!hospital) throw ApiError.notFound('Hospital profile not found');

  const staffMember = hospital.staff.find(
    (s) => s._id.toString() === id || s.userId.toString() === id
  );

  if (!staffMember) {
    throw ApiError.notFound('Staff member not found in this hospital roster');
  }

  const user = await User.findById(staffMember.userId);
  if (!user) {
    throw ApiError.notFound('Associated user account not found');
  }

  const newPlainPassword = generateSecurePassword(10);
  const hashedPassword = await bcrypt.hash(newPlainPassword, 10);

  user.password = hashedPassword;
  await user.save();

  return sendSuccess(res, {
    message: `Password reset successfully for ${staffMember.name}`,
    data: {
      staffId: user._id,
      name: staffMember.name,
      loginId: user.loginId,
      plainPassword: newPlainPassword, // Returned ONCE upon reset
    },
  });
});
