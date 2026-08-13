import asyncHandler from '../../utils/asyncHandler.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import config from '../../config/index.js';
import { generateTokenPair } from '../../utils/jwt.js';
import { timingSafeCompare } from '../../utils/crypto.util.js';
import { logAdminAction } from './auditLogger.js';
import User from '../user/user.model.js';
import Doctor from '../doctor/doctor.model.js';
import Lab from '../lab/lab.model.js';
import Hospital from '../hospital/hospital.model.js';
import Appointment from '../appointment/appointment.model.js';
import AmbulanceRequest from '../ambulance/ambulanceRequest.model.js';
import Withdrawal from '../doctor/withdrawal.model.js';
import Referral from '../referral/referral.model.js';

/**
 * POST /api/v1/admin/login
 * Validates env-configured admin credentials and issues signed JWT pair via HttpOnly cookies and response.
 */
export const adminLogin = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    throw ApiError.badRequest('Email and password are required');
  }

  const isEmailValid = timingSafeCompare(
    email.trim().toLowerCase(),
    config.admin.email.trim().toLowerCase()
  );
  const isPasswordValid = timingSafeCompare(password, config.admin.password);

  if (!isEmailValid || !isPasswordValid) {
    await logAdminAction({
      req,
      action: 'ADMIN_LOGIN_FAILED',
      targetType: 'auth',
      details: { attemptedEmail: email },
    });
    throw ApiError.unauthorized('Invalid email or password');
  }

  // Find or create admin User document in MongoDB
  let adminUser = await User.findOne({ email: config.admin.email.toLowerCase() });
  if (!adminUser) {
    adminUser = await User.create({
      firebaseUid: `admin_env_${Date.now()}`,
      authProvider: 'email',
      name: 'KnockMedic Admin',
      email: config.admin.email.toLowerCase(),
      role: 'admin',
      isProfileComplete: true,
    });
  } else if (adminUser.role !== 'admin') {
    adminUser.role = 'admin';
    await adminUser.save();
  }

  const { accessToken, refreshToken } = generateTokenPair(adminUser._id);

  // Set HttpOnly, Secure, SameSite=Strict cookies
  const isProduction = config.env === 'production';
  res.cookie('accessToken', accessToken, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    maxAge: 15 * 60 * 1000, // 15 mins
  });

  res.cookie('refreshToken', refreshToken, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  });

  req.user = adminUser;
  await logAdminAction({
    req,
    action: 'ADMIN_LOGIN_SUCCESS',
    targetType: 'auth',
    targetId: adminUser._id,
  });

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Admin login successful',
    data: {
      accessToken,
      refreshToken,
      user: {
        id: adminUser._id,
        name: adminUser.name,
        email: adminUser.email,
        role: 'admin',
      },
    },
  });
});

/**
 * POST /api/v1/admin/logout
 * Clears HttpOnly authentication session cookies and invalidates session.
 */
export const adminLogout = asyncHandler(async (req, res) => {
  res.clearCookie('accessToken');
  res.clearCookie('refreshToken');

  if (req.user) {
    await logAdminAction({
      req,
      action: 'ADMIN_LOGOUT',
      targetType: 'auth',
      targetId: req.user._id,
    });
  }

  return sendSuccess(res, {
    message: 'Admin session terminated successfully',
  });
});

/**
 * GET /api/v1/admin/health
 * Health check endpoint for admin frontend.
 */
export const getAdminHealth = asyncHandler(async (_req, res) => {
  return sendSuccess(res, {
    statusCode: 200,
    message: 'Admin API is operational',
    data: {
      status: 'ok',
      service: 'knockmedic-admin-backend',
      timestamp: new Date().toISOString(),
    },
  });
});

/**
 * GET /api/v1/admin/alerts-summary
 * Single lightweight query returning action alerts and counts for the Header Bell Dropdown.
 */
export const getAdminAlertsSummary = asyncHandler(async (_req, res) => {
  const [
    pendingDoctorsCount,
    pendingLabsCount,
    pendingHospitalsCount,
    activeSOSCount,
    pendingPayoutsCount,
    flaggedReferralsCount,
  ] = await Promise.all([
    Doctor.countDocuments({ verificationStatus: 'pending' }),
    Lab.countDocuments({ verificationStatus: 'pending' }),
    Hospital.countDocuments({ isVerified: false }),
    AmbulanceRequest.countDocuments({
      status: { $in: ['searching', 'assigned', 'en-route', 'arrived'] },
    }),
    Withdrawal.countDocuments({ status: 'requested' }),
    Referral.countDocuments({ flagged: true }),
  ]);

  const pendingVerificationTotal = pendingDoctorsCount + pendingLabsCount + pendingHospitalsCount;

  const items = [];

  if (activeSOSCount > 0) {
    items.push({
      id: 'sos',
      title: 'Active SOS Emergencies',
      count: activeSOSCount,
      subtitle: `${activeSOSCount} live ambulance dispatch${activeSOSCount > 1 ? 'es' : ''} in progress`,
      href: '/sos',
      category: 'emergency',
    });
  }

  if (pendingVerificationTotal > 0) {
    items.push({
      id: 'verification',
      title: 'Pending Provider Verifications',
      count: pendingVerificationTotal,
      subtitle: `${pendingDoctorsCount} Docs, ${pendingLabsCount} Labs, ${pendingHospitalsCount} Hosp awaiting KYC review`,
      href: '/verification',
      category: 'verification',
    });
  }

  if (pendingPayoutsCount > 0) {
    items.push({
      id: 'payouts',
      title: 'Pending Payout Withdrawal Requests',
      count: pendingPayoutsCount,
      subtitle: `${pendingPayoutsCount} provider payout request${pendingPayoutsCount > 1 ? 's' : ''} queued`,
      href: '/wallet',
      category: 'finance',
    });
  }

  if (flaggedReferralsCount > 0) {
    items.push({
      id: 'referrals',
      title: 'Flagged High-Volume Referrals',
      count: flaggedReferralsCount,
      subtitle: `${flaggedReferralsCount} referral record${flaggedReferralsCount > 1 ? 's' : ''} require audit`,
      href: '/referrals',
      category: 'compliance',
    });
  }

  const totalPendingAlerts = items.reduce((acc, item) => acc + item.count, 0);

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Admin alerts summary fetched',
    data: {
      totalPendingAlerts,
      items,
    },
  });
});

/**
 * GET /api/v1/admin/stats
 * Provides real database metrics, onboarding charts, and derived activity logs for the Admin Panel.
 */
export const getDashboardStats = asyncHandler(async (_req, res) => {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const dateKeyToday = now.toISOString().split('T')[0];

  // Parallel database queries for dashboard metrics
  const [
    sosCount,
    todayAppointmentsCount,
    pendingDoctorsCount,
    pendingLabsCount,
    pendingHospitalsCount,
    newSignupsCount,
    totalPatientsCount,
    totalDoctorsCount,
    totalLabsCount,
    recentUserGrowthRaw,
    recentAppointments,
    recentUsers,
    recentSOSRequests,
    recentDoctors,
  ] = await Promise.all([
    // 1. Active SOS requests
    AmbulanceRequest.countDocuments({
      status: { $in: ['searching', 'assigned', 'en-route', 'arrived'] },
    }),

    // 2. Today's appointments
    Appointment.countDocuments({ dateKey: dateKeyToday }),

    // 3. Pending Verifications
    Doctor.countDocuments({ verificationStatus: 'pending' }),
    Lab.countDocuments({ verificationStatus: 'pending' }),
    Hospital.countDocuments({ isVerified: false }),

    // 4. New signups in last 7 days
    User.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),

    // 5. Total Entity Counts
    User.countDocuments({ role: 'patient', isDeleted: false }),
    Doctor.countDocuments({ isActive: true }),
    Lab.countDocuments({ isActive: true }),

    // 6. User growth aggregation (last 7 days)
    User.aggregate([
      { $match: { createdAt: { $gte: sevenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),

    // 7. Recent activity sources
    Appointment.find().sort({ createdAt: -1 }).limit(4).lean(),
    User.find().sort({ createdAt: -1 }).limit(4).lean(),
    AmbulanceRequest.find().sort({ createdAt: -1 }).limit(4).lean(),
    Doctor.find({ verificationStatus: 'pending' }).sort({ createdAt: -1 }).limit(4).lean(),
  ]);

  // Construct fill for missing days in userGrowth chart to guarantee smooth 7-day data
  const daysMap = new Map();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dayStr = d.toISOString().split('T')[0];
    const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
    daysMap.set(dayStr, { date: dayName, dateKey: dayStr, signups: 0 });
  }

  recentUserGrowthRaw.forEach((item) => {
    if (daysMap.has(item._id)) {
      daysMap.get(item._id).signups = item.count;
    }
  });

  const formattedChartData = Array.from(daysMap.values());

  // Derive real activity log entries by merging collections
  const rawActivities = [];

  recentAppointments.forEach((apt) => {
    rawActivities.push({
      id: `apt_${apt._id}`,
      title: `New appointment booked: ${apt.doctorName || 'Doctor'} with ${apt.patient?.name || 'Patient'}`,
      type: 'appointment',
      status: apt.status,
      timestamp: apt.createdAt || new Date(),
      badge: apt.status,
      badgeVariant: apt.status === 'confirmed' || apt.status === 'booked' ? 'default' : 'warning',
    });
  });

  recentUsers.forEach((usr) => {
    rawActivities.push({
      id: `usr_${usr._id}`,
      title: `New user account created: ${usr.name || 'User'} (${usr.role || 'patient'})`,
      type: 'user',
      status: 'active',
      timestamp: usr.createdAt || new Date(),
      badge: usr.role || 'patient',
      badgeVariant: 'secondary',
    });
  });

  recentSOSRequests.forEach((sos) => {
    rawActivities.push({
      id: `sos_${sos._id}`,
      title: `SOS Emergency call: ${sos.emergencyType} (${sos.status})`,
      type: 'sos',
      status: sos.status,
      timestamp: sos.createdAt || new Date(),
      badge: sos.status,
      badgeVariant: 'destructive',
    });
  });

  recentDoctors.forEach((doc) => {
    rawActivities.push({
      id: `doc_${doc._id}`,
      title: `Doctor KYC submitted: Dr. ${doc.name} (${doc.specialization})`,
      type: 'doctor',
      status: 'pending',
      timestamp: doc.createdAt || new Date(),
      badge: 'KYC Pending',
      badgeVariant: 'warning',
    });
  });

  // Sort merged activities chronologically descending
  const activityLog = rawActivities
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 8);

  const totalPendingVerifications =
    pendingDoctorsCount + pendingLabsCount + pendingHospitalsCount;

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Dashboard statistics retrieved successfully',
    data: {
      metrics: {
        sosCount,
        todayAppointments: todayAppointmentsCount,
        pendingVerifications: totalPendingVerifications,
        pendingDoctors: pendingDoctorsCount,
        pendingLabs: pendingLabsCount,
        pendingHospitals: pendingHospitalsCount,
        newSignups: newSignupsCount,
        totalPatients: totalPatientsCount,
        totalDoctors: totalDoctorsCount,
        totalLabs: totalLabsCount,
      },
      charts: {
        userGrowth: formattedChartData,
      },
      activityLog,
    },
  });
});
