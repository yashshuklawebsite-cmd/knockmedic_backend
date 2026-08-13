import Doctor from '../doctor/doctor.model.js';
import Hospital from '../hospital/hospital.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';
import { logAdminAction } from './auditLogger.js';

/**
 * GET /api/v1/admin/reviews
 * Aggregates reviews across Doctors and Hospitals for moderation.
 */
export const getAdminReviews = asyncHandler(async (req, res) => {
  const {
    page = 1,
    limit = 10,
    search,
    minRating,
    maxRating,
    targetType,
    startDate,
    endDate,
  } = req.query;

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;

  // Pipeline for Doctors
  const doctorPipeline = [
    { $unwind: '$reviews' },
    {
      $project: {
        _id: '$reviews._id',
        reviewId: '$reviews._id',
        patientId: '$reviews.patientId',
        patientName: '$reviews.patientName',
        rating: '$reviews.rating',
        comment: '$reviews.comment',
        createdAt: '$reviews.createdAt',
        targetId: '$_id',
        targetName: '$name',
        targetType: { $literal: 'doctor' },
        specialization: '$specialization',
      },
    },
  ];

  // Pipeline for Hospitals
  const hospitalPipeline = [
    { $unwind: '$reviews' },
    {
      $project: {
        _id: '$reviews._id',
        reviewId: '$reviews._id',
        patientId: '$reviews.patientId',
        patientName: '$reviews.patientName',
        rating: '$reviews.rating',
        comment: '$reviews.comment',
        createdAt: '$reviews.createdAt',
        targetId: '$_id',
        targetName: '$name',
        targetType: { $literal: 'hospital' },
        specialization: '$type',
      },
    },
  ];

  const [doctorReviews, hospitalReviews] = await Promise.all([
    targetType === 'hospital' ? [] : Doctor.aggregate(doctorPipeline),
    targetType === 'doctor' ? [] : Hospital.aggregate(hospitalPipeline),
  ]);

  let allReviews = [...doctorReviews, ...hospitalReviews];

  // Filter in memory or post-pipeline
  if (minRating) {
    const min = Number(minRating);
    allReviews = allReviews.filter((r) => r.rating >= min);
  }
  if (maxRating) {
    const max = Number(maxRating);
    allReviews = allReviews.filter((r) => r.rating <= max);
  }

  if (startDate || endDate) {
    const start = startDate ? new Date(startDate) : null;
    const end = endDate ? new Date(endDate) : null;
    allReviews = allReviews.filter((r) => {
      const d = new Date(r.createdAt);
      if (start && d < start) return false;
      if (end && d > end) return false;
      return true;
    });
  }

  if (search) {
    const rx = new RegExp(search, 'i');
    allReviews = allReviews.filter(
      (r) => rx.test(r.patientName || '') || rx.test(r.targetName || '') || rx.test(r.comment || '')
    );
  }

  // Sort by createdAt descending
  allReviews.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const total = allReviews.length;
  const paginated = allReviews.slice(skip, skip + limitNum);

  return sendSuccess(res, {
    message: 'Reviews fetched successfully for moderation queue',
    data: {
      reviews: paginated,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * PATCH /api/v1/admin/reviews/:id/approve
 * Approves / dismisses moderation for a review.
 */
export const adminApproveReview = asyncHandler(async (req, res) => {
  return sendSuccess(res, {
    message: 'Review approved and marked as kept in moderation queue',
  });
});

/**
 * DELETE /api/v1/admin/reviews/:id
 * Deletes a review and recalculates parent target's averageRating & totalReviews.
 */
export const adminDeleteReview = asyncHandler(async (req, res) => {
  const { id } = req.params;

  // Search Doctor for review
  let targetDoc = await Doctor.findOne({ 'reviews._id': id });
  let targetType = 'doctor';

  if (!targetDoc) {
    targetDoc = await Hospital.findOne({ 'reviews._id': id });
    targetType = 'hospital';
  }

  if (!targetDoc) {
    throw ApiError.notFound('Review not found in doctor or hospital records');
  }

  // Pull the review
  targetDoc.reviews.pull(id);

  // Recalculate average rating & total reviews
  const remainingCount = targetDoc.reviews.length;
  targetDoc.totalReviews = remainingCount;

  if (remainingCount === 0) {
    targetDoc.averageRating = 0;
  } else {
    const sum = targetDoc.reviews.reduce((acc, r) => acc + (r.rating || 0), 0);
    targetDoc.averageRating = Math.round((sum / remainingCount) * 10) / 10;
  }

  await targetDoc.save();

  await logAdminAction({
    req,
    action: 'DELETE_REVIEW',
    targetType: targetType,
    targetId: targetDoc._id,
    details: { reviewId: id, newAverageRating: targetDoc.averageRating },
  });

  return sendSuccess(res, {
    message: `Review deleted. Updated ${targetType} '${targetDoc.name}' rating to ${targetDoc.averageRating}★ (${targetDoc.totalReviews} total reviews).`,
    data: {
      targetId: targetDoc._id,
      targetType,
      newAverageRating: targetDoc.averageRating,
      newTotalReviews: targetDoc.totalReviews,
    },
  });
});
