import express from 'express';
import {
  getProfile,
  updateProfile,
  updateAvatar,
  uploadAvatar,
  addAddress,
  updateAddress,
  deleteAddress,
  addEmergencyContact,
  deleteEmergencyContact,
  updateMedicalInfo,
  updateLocation,
  deleteAccount,
} from './user.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { mongoIdSchema } from '../../middleware/validate.middleware.js';
import { avatarUpload, ensureUploadsConfigured } from '../../config/cloudinary.js';
import {
  updateProfileSchema,
  addressSchema,
  emergencyContactSchema,
  medicalInfoSchema,
  locationSchema,
  avatarSchema,
} from './user.validation.js';

const router = express.Router();

// All user routes require authentication
router.use(verifyJWT);

// Profile
router.get( '/profile',           getProfile);
router.patch('/profile',          validate(updateProfileSchema), updateProfile);
router.patch('/avatar',           validate(avatarSchema),        updateAvatar);
router.post('/avatar/upload',     ensureUploadsConfigured, avatarUpload.single('file'), uploadAvatar);

// Addresses
router.post(  '/addresses',                 validate(addressSchema),              addAddress);
router.patch( '/addresses/:addressId',      validate(addressSchema),              updateAddress);
router.delete('/addresses/:addressId',      deleteAddress);

// Emergency contacts
router.post(  '/emergency-contacts',           validate(emergencyContactSchema), addEmergencyContact);
router.delete('/emergency-contacts/:contactId',                                  deleteEmergencyContact);

// Medical info
router.patch('/medical-info', validate(medicalInfoSchema), updateMedicalInfo);

// Location
router.patch('/location', validate(locationSchema), updateLocation);

// Account
router.delete('/account', deleteAccount);

export default router;
