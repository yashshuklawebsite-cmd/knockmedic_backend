import PatientEnquiry from './enquiry.model.js';
import { ApiError } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import logger from '../../utils/logger.js';

/**
 * Public: Create a new patient enquiry from the landing page popup or website
 * POST /api/v1/enquiries
 */
export const createEnquiry = asyncHandler(async (req, res) => {
  const { category, enquiry, phone } = req.body;

  if (!phone || typeof phone !== 'string') {
    throw ApiError.badRequest('Please provide a valid phone number');
  }

  // Clean phone number: extract digits
  const cleanPhone = phone.replace(/\D/g, '');
  const digitsOnly = cleanPhone.length > 10 ? cleanPhone.slice(-10) : cleanPhone;

  if (!/^[6-9]\d{9}$/.test(digitsOnly)) {
    throw ApiError.badRequest('Please enter a valid 10-digit Indian mobile number');
  }

  if (!enquiry || typeof enquiry !== 'string' || enquiry.trim().length < 2) {
    throw ApiError.badRequest('Please describe your requirement or question');
  }

  // Generate unique human-readable reference ID
  const referenceId = `KM-${Math.floor(100000 + Math.random() * 900000)}`;

  const newDoc = await PatientEnquiry.create({
    referenceId,
    category: ['doctor', 'lab', 'emergency', 'general'].includes(category) ? category : 'doctor',
    enquiry: enquiry.trim(),
    phone: `+91 ${digitsOnly}`,
    status: 'pending',
    metadata: {
      ip: req.ip || req.headers['x-forwarded-for'] || '',
      userAgent: req.headers['user-agent'] || '',
      source: 'landing_popup',
    },
  });

  logger.info(`[Patient Enquiry] Created new enquiry #${referenceId} for phone ${newDoc.phone}`);

  res.status(201).json({
    success: true,
    message: 'Your assistance request has been received. Our care team will contact you shortly.',
    referenceId: newDoc.referenceId,
    data: newDoc,
  });
});

/**
 * Admin: Get paginated and filtered list of patient enquiries
 * GET /api/v1/enquiries
 */
export const getEnquiries = asyncHandler(async (req, res) => {
  const {
    page = 1,
    limit = 20,
    status = 'all',
    category = 'all',
    search = '',
  } = req.query;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (pageNum - 1) * limitNum;

  // Build filter query
  const query = {};

  if (status && status !== 'all') {
    query.status = status;
  }

  if (category && category !== 'all') {
    query.category = category;
  }

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { phone: searchRegex },
      { referenceId: searchRegex },
      { enquiry: searchRegex },
      { notes: searchRegex },
    ];
  }

  const [enquiries, total, countPending, countInProgress, countContacted, countResolved, countEmergency] =
    await Promise.all([
      PatientEnquiry.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      PatientEnquiry.countDocuments(query),
      PatientEnquiry.countDocuments({ status: 'pending' }),
      PatientEnquiry.countDocuments({ status: 'in_progress' }),
      PatientEnquiry.countDocuments({ status: 'contacted' }),
      PatientEnquiry.countDocuments({ status: 'resolved' }),
      PatientEnquiry.countDocuments({ category: 'emergency', status: { $ne: 'resolved' } }),
    ]);

  res.status(200).json({
    success: true,
    data: enquiries,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum) || 1,
    },
    counts: {
      total,
      pending: countPending,
      in_progress: countInProgress,
      contacted: countContacted,
      resolved: countResolved,
      emergencyActive: countEmergency,
    },
  });
});

/**
 * Admin: Get enquiry details by ID
 * GET /api/v1/enquiries/:id
 */
export const getEnquiryById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const doc = await PatientEnquiry.findById(id).lean();
  if (!doc) {
    throw ApiError.notFound('Enquiry not found');
  }

  res.status(200).json({
    success: true,
    data: doc,
  });
});

/**
 * Admin: Update enquiry status, add internal notes, or assign staff
 * PATCH /api/v1/enquiries/:id
 */
export const updateEnquiryStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status, notes, assignedTo } = req.body;

  const doc = await PatientEnquiry.findById(id);
  if (!doc) {
    throw ApiError.notFound('Enquiry not found');
  }

  if (status) {
    doc.status = status;
    if (status === 'contacted' && !doc.contactedAt) {
      doc.contactedAt = new Date();
    }
    if (status === 'resolved' && !doc.resolvedAt) {
      doc.resolvedAt = new Date();
    }
  }

  if (typeof notes === 'string') {
    doc.notes = notes.trim();
  }

  if (assignedTo !== undefined) {
    doc.assignedTo = assignedTo || null;
  }

  await doc.save();

  logger.info(`[Patient Enquiry] Updated enquiry #${doc.referenceId} status=${doc.status}`);

  res.status(200).json({
    success: true,
    message: 'Enquiry updated successfully',
    data: doc,
  });
});

/**
 * Admin: Delete enquiry
 * DELETE /api/v1/enquiries/:id
 */
export const deleteEnquiry = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const doc = await PatientEnquiry.findByIdAndDelete(id);
  if (!doc) {
    throw ApiError.notFound('Enquiry not found');
  }

  logger.info(`[Patient Enquiry] Deleted enquiry #${doc.referenceId}`);

  res.status(200).json({
    success: true,
    message: 'Enquiry deleted successfully',
  });
});
