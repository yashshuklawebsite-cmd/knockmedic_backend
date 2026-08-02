import express from 'express';
import {
  createPrescription, uploadPrescription, listPrescriptions,
  getPrescriptionById, downloadPrescription, deletePrescription,
} from './prescription.controller.js';
import {
  createDoctorPrescription, listDoctorPrescriptions, generatePrescriptionPdf,
} from './doctorPrescription.controller.js';
import { verifyJWT } from '../../middleware/auth.middleware.js';
import { validate, mongoIdSchema } from '../../middleware/validate.middleware.js';
import { uploadRateLimiter } from '../../middleware/rateLimiter.middleware.js';
import { prescriptionUpload, ensureUploadsConfigured } from '../../config/cloudinary.js';
import {
  createPrescriptionSchema, uploadPrescriptionSchema, listPrescriptionsQuerySchema,
  doctorPrescriptionSchema,
} from './prescription.validation.js';

const router = express.Router();

router.use(verifyJWT);

router.post('/', validate(createPrescriptionSchema), createPrescription);
router.post('/upload',
  uploadRateLimiter,
  ensureUploadsConfigured,
  prescriptionUpload.single('file'),
  validate(uploadPrescriptionSchema),
  uploadPrescription,
);

// Doctor-side (declared before '/:id')
router.post('/doctor', validate(doctorPrescriptionSchema), createDoctorPrescription);
router.get('/doctor', listDoctorPrescriptions);
router.post('/:id/pdf', validate(mongoIdSchema('id'), 'params'), generatePrescriptionPdf);

router.get('/', validate(listPrescriptionsQuerySchema, 'query'), listPrescriptions);
router.get('/:id',          validate(mongoIdSchema('id'), 'params'), getPrescriptionById);
router.get('/:id/download', validate(mongoIdSchema('id'), 'params'), downloadPrescription);
router.delete('/:id',       validate(mongoIdSchema('id'), 'params'), deletePrescription);

export default router;
