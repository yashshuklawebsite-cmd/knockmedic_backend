import express from 'express';
import {
  getAdminHealth,
  getDashboardStats,
  getAdminAlertsSummary,
  adminLogin,
  adminLogout,
} from './admin.controller.js';
import {
  getAdminAppointments,
  getAdminAppointmentById,
  adminCancelAppointment,
  adminRescheduleAppointment,
} from './adminAppointments.controller.js';
import {
  getAdminReferrals,
  adminApproveReferralCredit,
  adminDisputeReferral,
} from './adminReferrals.controller.js';
import {
  getAdminWallets,
  getAdminWalletTransactions,
  getAdminPayouts,
  getAdminPayoutDetail,
  adminApprovePayout,
  adminRejectPayout,
} from './adminWallet.controller.js';
import {
  getAdminLabTests,
  createAdminLabTest,
  updateAdminLabTest,
  deleteAdminLabTest,
  getAdminLabsList,
  getAdminTestPricing,
  updateAdminTestPricing,
} from './adminLabCatalog.controller.js';
import {
  sendAdminNotification,
  getAdminNotificationHistory,
  getAdminBanners,
  createAdminBanner,
  updateAdminBanner,
  deleteAdminBanner,
} from './adminContent.controller.js';
import {
  getAdminReviews,
  adminApproveReview,
  adminDeleteReview,
} from './adminReviews.controller.js';
import {
  getAdminUserGrowth,
  getAdminAppointmentFunnel,
  getAdminRevenueAnalytics,
  exportAdminCSV,
} from './adminAnalytics.controller.js';
import {
  getAdminEventPayments,
  syncAdminCashfreePayments,
} from './adminEvents.controller.js';
import { verifyJWT, requireRole } from '../../middleware/auth.middleware.js';
import {
  adminLoginRateLimiter,
  adminNotificationRateLimiter,
} from '../../middleware/rateLimiter.middleware.js';

const router = express.Router();

// Public endpoints
router.get('/health', getAdminHealth);
router.post('/login', adminLoginRateLimiter, adminLogin);

// All subsequent admin routes require valid JWT + admin role
router.use(verifyJWT);
router.use(requireRole('admin'));

// Logout endpoint
router.post('/logout', adminLogout);

// Dashboard Overview & Telemetry
router.get('/stats', getDashboardStats);
router.get('/alerts-summary', getAdminAlertsSummary);

// Appointments Management
router.get('/appointments', getAdminAppointments);
router.get('/appointments/:id', getAdminAppointmentById);
router.patch('/appointments/:id/cancel', adminCancelAppointment);
router.patch('/appointments/:id/reschedule', adminRescheduleAppointment);

// Referral Tracking
router.get('/referrals', getAdminReferrals);
router.patch('/referrals/:id/credit', adminApproveReferralCredit);
router.patch('/referrals/:id/dispute', adminDisputeReferral);

// Wallet & Payments Management
router.get('/wallets', getAdminWallets);
router.get('/wallets/:ownerId/transactions', getAdminWalletTransactions);
router.get('/payouts', getAdminPayouts);
router.get('/payouts/:id', getAdminPayoutDetail);
router.patch('/payouts/:id/approve', adminApprovePayout);
router.patch('/payouts/:id/reject', adminRejectPayout);

// Lab Catalog Management
router.get('/lab-tests', getAdminLabTests);
router.post('/lab-tests', createAdminLabTest);
router.patch('/lab-tests/:testName', updateAdminLabTest);
router.delete('/lab-tests/:testName', deleteAdminLabTest);
router.get('/labs', getAdminLabsList);
router.get('/lab-tests/:testName/pricing', getAdminTestPricing);
router.patch('/lab-tests/:testName/pricing', updateAdminTestPricing);

// Content & Notifications Management
router.post('/notifications/send', adminNotificationRateLimiter, sendAdminNotification);
router.get('/notifications/history', getAdminNotificationHistory);
router.get('/banners', getAdminBanners);
router.post('/banners', createAdminBanner);
router.patch('/banners/:id', updateAdminBanner);
router.delete('/banners/:id', deleteAdminBanner);

// Reviews Moderation Management
router.get('/reviews', getAdminReviews);
router.patch('/reviews/:id/approve', adminApproveReview);
router.delete('/reviews/:id', adminDeleteReview);

// Analytics & Export Management
router.get('/analytics/user-growth', getAdminUserGrowth);
router.get('/analytics/appointment-funnel', getAdminAppointmentFunnel);
router.get('/analytics/revenue', getAdminRevenueAnalytics);
router.get('/analytics/export', exportAdminCSV);

// Events & Cashfree Payments Ledger
router.get('/events/payments', getAdminEventPayments);
router.post('/events/payments/sync', syncAdminCashfreePayments);

export default router;
