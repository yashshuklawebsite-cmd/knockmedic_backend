import { Router } from 'express';
import { verifyJWT, requireRole } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import {
  salesLoginSchema,
  createLeadSchema,
  updateLeadStatusSchema,
  createSalesUserSchema,
  commissionApprovalSchema,
  createPayoutSchema,
  updatePayoutSchema,
  inviteMemberSchema,
} from './sales.validation.js';
import {
  salesLogin,
  salesGoogleLogin,
  getSalesMe,
  getDashboard,
  createLead,
  getMyLeads,
  getAllLeads,
  getLeadDetail,
  updateLeadStatus,
  getMyEarnings,
  getAllCommissions,
  approveCommission,
  getAllPayouts,
  createPayout,
  updatePayout,
  getAllSalesProfiles,
  getPartnerStats,
  getSinglePartnerDetail,
  createSalesUser,
  inviteSalesMember,
  getAllSlabs,
  createSlab,
  getAuditLogs,
} from './sales.controller.js';

const P = 'sales_partner';
const C = 'sales_coordinator';
const M = 'sales_manager';
const F = 'sales_finance';
const SA = 'sales_super_admin';
const STAFF = [C, M, F, SA, 'admin'];
const ALL = [P, C, M, F, SA, 'admin'];

const router = Router();

// ─── Authentication & Profile ────────────────────────────────────────────────
router.post('/auth/login', validate(salesLoginSchema, 'body'), salesLogin);
router.post('/auth/google', salesGoogleLogin);
router.get('/auth/me', verifyJWT, requireRole(...ALL), getSalesMe);

// ─── Dashboard ───────────────────────────────────────────────────────────────
router.get('/dashboard', verifyJWT, requireRole(...ALL), getDashboard);

// ─── Leads ───────────────────────────────────────────────────────────────────
router.post('/leads', verifyJWT, requireRole(P), validate(createLeadSchema, 'body'), createLead);
router.get('/leads/my', verifyJWT, requireRole(P), getMyLeads);
router.get('/leads', verifyJWT, requireRole(...STAFF), getAllLeads);
router.get('/leads/:leadId', verifyJWT, requireRole(...ALL), getLeadDetail);
router.patch('/leads/:leadId/status', verifyJWT, requireRole(...STAFF), validate(updateLeadStatusSchema, 'body'), updateLeadStatus);

// ─── Earnings ────────────────────────────────────────────────────────────────
router.get('/earnings/my', verifyJWT, requireRole(P), getMyEarnings);

// ─── Commissions ─────────────────────────────────────────────────────────────
router.get('/commissions', verifyJWT, requireRole(F, SA), getAllCommissions);
router.patch('/commissions/:commissionId', verifyJWT, requireRole(F, SA), validate(commissionApprovalSchema, 'body'), approveCommission);

// ─── Payouts ─────────────────────────────────────────────────────────────────
router.get('/payouts', verifyJWT, requireRole(F, SA), getAllPayouts);
router.post('/payouts', verifyJWT, requireRole(F, SA), validate(createPayoutSchema, 'body'), createPayout);
router.patch('/payouts/:payoutId', verifyJWT, requireRole(F, SA), validate(updatePayoutSchema, 'body'), updatePayout);

// ─── Team / User Management ──────────────────────────────────────────────────
router.get('/team/stats', verifyJWT, requireRole('sales_manager', 'sales_finance', 'sales_super_admin', 'admin'), getPartnerStats);
router.get('/team/:profileId/detail', verifyJWT, requireRole('sales_manager', 'sales_finance', 'sales_super_admin', 'admin'), getSinglePartnerDetail);
router.get('/team', verifyJWT, requireRole(C, M, SA, 'admin'), getAllSalesProfiles);
router.post('/team/create', verifyJWT, requireRole(SA, 'admin'), validate(createSalesUserSchema, 'body'), createSalesUser);
router.post('/team/invite', verifyJWT, requireRole(SA, 'admin'), validate(inviteMemberSchema, 'body'), inviteSalesMember);

// ─── Commission Slabs ────────────────────────────────────────────────────────
router.get('/slabs', verifyJWT, requireRole(F, SA), getAllSlabs);
router.post('/slabs', verifyJWT, requireRole(SA), createSlab);

// ─── Audit Log ───────────────────────────────────────────────────────────────
router.get('/audit', verifyJWT, requireRole(SA), getAuditLogs);

export default router;
