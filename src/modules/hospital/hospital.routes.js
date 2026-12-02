import express from 'express';
import {
  listHospitals,
  getHospitalTypes,
  getNearbyHospitals,
  getHospitalById,
  getHospitalMe,
  submitOnboarding,
  saveOnboardingDraft,
  updateHospitalProfile,
  uploadHospitalDocument,
  deleteHospitalDocument,
  listHospitalDoctors,
  inviteHospitalDoctor,
  toggleHospitalDoctorStatus,
  toggleHospitalDoctorCashOnClinic,
  removeHospitalDoctorAffiliation,
  listHospitalAppointments,
  updateHospitalAppointmentStatus,
  listHospitalReferrals,
  updateHospitalReferralStatus,
  listHospitalAmbulances,
  createHospitalAmbulance,
  deleteHospitalAmbulance,
  toggleAmbulanceAvailability,
  listHospitalSOSRequests,
  acceptHospitalSOSRequest,
  declineHospitalSOSRequest,
  updateSOSRequestStatus,
  listHospitalLabServices,
  addHospitalLabTest,
  updateHospitalLabTest,
  deleteHospitalLabTest,
  listHospitalNotifications,
  markHospitalNotificationRead,
  markAllHospitalNotificationsRead,
  listBedWards,
  createBedWard,
  updateBedWard,
  deleteBedWard,
  listBedChangeLogs,
  searchPatients,
  assignBed,
  releaseBed,
} from './hospital.controller.js';
import {
  createFrontDeskStaff,
  listStaff,
  toggleStaffStatus,
  resetStaffPassword,
} from './hospitalStaff.controller.js';
import { verifyJWT, requireRole } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { searchRateLimiter, authRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { hospitalDocUpload } from '../../config/cloudinary.js';
import {
  listHospitalsQuerySchema,
  nearbyHospitalsQuerySchema,
  onboardingSchema,
  draftSchema,
  profileUpdateSchema,
  createBedWardSchema,
  updateBedWardSchema,
  bedChangeLogQuerySchema,
  assignBedSchema,
  releaseBedSchema,
} from './hospital.validation.js';

const router = express.Router();

router.use(verifyJWT);

// Static paths declared BEFORE '/:id' so they aren't swallowed by it.
router.get('/me',                  getHospitalMe);
router.post('/onboarding',         requireRole('hospital'), authRateLimiter, validate(onboardingSchema), submitOnboarding);
router.patch('/onboarding/draft',    requireRole('hospital'), authRateLimiter, validate(draftSchema), saveOnboardingDraft);
router.post('/onboarding/documents', requireRole('hospital'), authRateLimiter, hospitalDocUpload.single('file'), uploadHospitalDocument);
router.delete('/onboarding/documents/:type', requireRole('hospital'), authRateLimiter, deleteHospitalDocument);

// Profile Management (PRD Section 7.2) - Hospital Owner Only
router.get('/profile',            getHospitalMe);
router.put('/profile',            requireRole('hospital'), validate(profileUpdateSchema), updateHospitalProfile);
router.patch('/profile',          requireRole('hospital'), validate(profileUpdateSchema), updateHospitalProfile);
router.post('/profile/documents',  requireRole('hospital'), authRateLimiter, hospitalDocUpload.single('file'), uploadHospitalDocument);

// Staff Management Module (Front Desk) - Hospital Owner Only
router.post('/staff/create',              requireRole('hospital'), createFrontDeskStaff);
router.get('/staff',                      requireRole('hospital'), listStaff);
router.patch('/staff/:id/status',         requireRole('hospital'), toggleStaffStatus);
router.patch('/staff/:id/reset-password', requireRole('hospital'), resetStaffPassword);

// Doctor Management Module (PRD Section 7.3)
router.get('/doctors',                              requireRole('hospital', 'front_desk'), listHospitalDoctors);
router.post('/doctors/invite',                      requireRole('hospital'), inviteHospitalDoctor);
router.patch('/doctors/:doctorId/status',           requireRole('hospital'), toggleHospitalDoctorStatus);
router.patch('/doctors/:doctorId/cash-on-clinic',   requireRole('hospital'), toggleHospitalDoctorCashOnClinic);
router.delete('/doctors/:doctorId',                 requireRole('hospital'), removeHospitalDoctorAffiliation);

// Appointments Management Module (PRD Section 7.4) - Hospital + Front Desk
router.get('/appointments',                           requireRole('hospital', 'front_desk'), listHospitalAppointments);
router.patch('/appointments/:appointmentId/status',    requireRole('hospital', 'front_desk'), updateHospitalAppointmentStatus);

// Referral Tracking Module (PRD Section 7.5) - Hospital Owner Only
router.get('/referrals',                         requireRole('hospital'), listHospitalReferrals);
router.patch('/referrals/:referralId/status',    requireRole('hospital'), updateHospitalReferralStatus);

// Ambulance & SOS Panel Module (PRD Section 7.6) - Hospital + Front Desk
router.get('/ambulances',                                   requireRole('hospital', 'front_desk'), listHospitalAmbulances);
router.get('/ambulance',                                    requireRole('hospital', 'front_desk'), listHospitalAmbulances);
router.post('/ambulances',                                  requireRole('hospital'), createHospitalAmbulance);
router.post('/ambulance/create',                            requireRole('hospital'), createHospitalAmbulance);
router.patch('/ambulances/:ambulanceId/availability',       requireRole('hospital', 'front_desk'), toggleAmbulanceAvailability);
router.delete('/ambulances/:ambulanceId',                  requireRole('hospital'), deleteHospitalAmbulance);
router.get('/sos-requests',                                 requireRole('hospital', 'front_desk'), listHospitalSOSRequests);
router.get('/ambulance/sos-requests',                       requireRole('hospital', 'front_desk'), listHospitalSOSRequests);
router.patch('/ambulance/sos-requests/:requestId/accept',   requireRole('hospital', 'front_desk'), acceptHospitalSOSRequest);
router.patch('/ambulance/sos-requests/:requestId/decline',  requireRole('hospital', 'front_desk'), declineHospitalSOSRequest);
router.patch('/sos-requests/:requestId/accept',             requireRole('hospital', 'front_desk'), acceptHospitalSOSRequest);
router.patch('/sos-requests/:requestId/decline',            requireRole('hospital', 'front_desk'), declineHospitalSOSRequest);
router.patch('/sos-requests/:requestId/status',            requireRole('hospital', 'front_desk'), updateSOSRequestStatus);
router.patch('/ambulance/sos-requests/:requestId/status',   requireRole('hospital', 'front_desk'), updateSOSRequestStatus);

// Lab Services Module (PRD Section 7.7) - Hospital Owner Only
router.get('/lab-services',               requireRole('hospital'), listHospitalLabServices);
router.post('/lab-services',              requireRole('hospital'), addHospitalLabTest);
router.patch('/lab-services/:testId',     requireRole('hospital'), updateHospitalLabTest);
router.delete('/lab-services/:testId',    requireRole('hospital'), deleteHospitalLabTest);

// Bed Management Module
router.get('/beds',                requireRole('hospital', 'front_desk'), listBedWards);
router.get('/beds/change-log',     requireRole('hospital'), validate(bedChangeLogQuerySchema, 'query'), listBedChangeLogs);
router.get('/beds/search-patients', requireRole('hospital', 'front_desk'), searchPatients);
router.post('/beds/assign',        requireRole('hospital', 'front_desk'), validate(assignBedSchema), assignBed);
router.post('/beds/release',       requireRole('hospital', 'front_desk'), validate(releaseBedSchema), releaseBed);
router.post('/beds',               requireRole('hospital'), validate(createBedWardSchema), createBedWard);
router.patch('/beds/:wardId',      requireRole('hospital'), validate(updateBedWardSchema), updateBedWard);
router.delete('/beds/:wardId',     requireRole('hospital'), deleteBedWard);

// Notifications Module (PRD Section 7.9)
router.get('/notifications',                         listHospitalNotifications);
router.patch('/notifications/read-all',              markAllHospitalNotificationsRead);
router.patch('/notifications/:id/read', validate(mongoIdSchema('id'), 'params'), markHospitalNotificationRead);

router.get('/types',  getHospitalTypes);
router.get('/nearby', searchRateLimiter, validate(nearbyHospitalsQuerySchema, 'query'), getNearbyHospitals);
router.get('/',       searchRateLimiter, validate(listHospitalsQuerySchema, 'query'),   listHospitals);
router.get('/:id',    validate(mongoIdSchema('id'), 'params'), getHospitalById);

export default router;

