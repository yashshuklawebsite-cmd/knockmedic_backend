import Prescription from './prescription.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta, escapeRegex } from '../../utils/query.util.js';
import { cloudinary, uploadBufferToCloudinary } from '../../config/cloudinary.js';
import logger from '../../utils/logger.js';

// ─── POST /api/v1/prescriptions ───────────────────────────────────────────────
// Store a structured prescription (medicines list).
export const createPrescription = asyncHandler(async (req, res) => {
  const body = req.body;
  const prescription = await Prescription.create({
    userId: req.user._id,
    appointmentId: body.appointmentId || null,
    doctorId: body.doctorId || null,
    doctorName: body.doctorName,
    specialization: body.specialization,
    patient: body.patient,
    date: body.date ? new Date(body.date) : new Date(),
    diagnosis: body.diagnosis,
    medicines: body.medicines,
    advice: body.advice,
    followUpDate: body.followUpDate ? new Date(body.followUpDate) : null,
    source: body.appointmentId ? 'appointment' : 'manual',
  });

  return sendSuccess(res, { statusCode: 201, message: 'Prescription saved', data: { prescription } });
});

// ─── POST /api/v1/prescriptions/upload ────────────────────────────────────────
// Store an uploaded prescription scan (multipart: file + minimal metadata).
export const uploadPrescription = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded (field name: "file")');
  const { doctorName, date, diagnosis } = req.body;
  const mimetype = req.file.mimetype;

  const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
    folder:   `knockmedic/prescriptions/${req.user._id}`,
    filename: req.file.originalname,
    mimetype,
  });

  const prescription = await Prescription.create({
    userId: req.user._id,
    doctorName,
    date: date ? new Date(date) : new Date(),
    diagnosis,
    medicines: [],
    source: 'uploaded',
    file: {
      url:          uploaded.secure_url,
      publicId:     uploaded.public_id,
      resourceType: uploaded.resource_type,
      format:       uploaded.format || (mimetype.split('/')[1] || '').toLowerCase(),
      sizeBytes:    uploaded.bytes || req.file.size || 0,
    },
  });

  return sendSuccess(res, { statusCode: 201, message: 'Prescription uploaded', data: { prescription } });
});

// ─── GET /api/v1/prescriptions ────────────────────────────────────────────────
export const listPrescriptions = asyncHandler(async (req, res) => {
  const { page, limit, source, search } = req.query;

  const filter = { userId: req.user._id };
  if (source) filter.source = source;
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ doctorName: rx }, { diagnosis: rx }, { 'medicines.name': rx }];
  }

  const skip = (page - 1) * limit;
  const [prescriptions, total] = await Promise.all([
    Prescription.find(filter).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
    Prescription.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Prescriptions fetched',
    data: { prescriptions, pagination: buildPaginationMeta(total, page, limit) },
  });
});

// ─── GET /api/v1/prescriptions/:id ────────────────────────────────────────────
export const getPrescriptionById = asyncHandler(async (req, res) => {
  const prescription = await Prescription.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!prescription) throw ApiError.notFound('Prescription not found');
  return sendSuccess(res, { data: { prescription } });
});

// ─── GET /api/v1/prescriptions/:id/download ───────────────────────────────────
export const downloadPrescription = asyncHandler(async (req, res) => {
  const prescription = await Prescription.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!prescription) throw ApiError.notFound('Prescription not found');
  if (!prescription.file?.publicId) {
    throw ApiError.badRequest('This prescription has no downloadable file (it is a structured record)');
  }

  const downloadUrl = cloudinary.url(prescription.file.publicId, {
    resource_type: prescription.file.resourceType,
    secure: true,
    flags: 'attachment',
  });

  return sendSuccess(res, { data: { url: prescription.file.url, downloadUrl } });
});

// ─── DELETE /api/v1/prescriptions/:id ─────────────────────────────────────────
export const deletePrescription = asyncHandler(async (req, res) => {
  const prescription = await Prescription.findOne({ _id: req.params.id, userId: req.user._id });
  if (!prescription) throw ApiError.notFound('Prescription not found');

  if (prescription.file?.publicId) {
    try {
      await cloudinary.uploader.destroy(prescription.file.publicId, { resource_type: prescription.file.resourceType });
    } catch (e) {
      logger.warn(`Cloudinary destroy failed for ${prescription.file.publicId}: ${e.message}`);
    }
  }

  await prescription.deleteOne();
  return sendSuccess(res, { message: 'Prescription deleted', data: {} });
});
