import Lab from './lab.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

const myLabDoc = async (userId) => {
  const lab = await Lab.findOne({ userId });
  if (!lab) throw ApiError.notFound('Lab profile not found');
  return lab;
};

// GET /api/v1/labs/catalog — the caller's full test catalog (incl. disabled).
export const getCatalog = asyncHandler(async (req, res) => {
  const lab = await Lab.findOne({ userId: req.user._id }).select('tests').lean();
  if (!lab) throw ApiError.notFound('Lab profile not found');
  return sendSuccess(res, { data: { tests: lab.tests || [] } });
});

// POST /api/v1/labs/catalog — add a test.
export const addTest = asyncHandler(async (req, res) => {
  const lab = await myLabDoc(req.user._id);
  lab.tests.push(req.body);
  await lab.save();
  const test = lab.tests[lab.tests.length - 1];
  return sendSuccess(res, { statusCode: 201, message: 'Test added', data: { test } });
});

// PATCH /api/v1/labs/catalog/:testId — edit a test.
export const updateTest = asyncHandler(async (req, res) => {
  const lab = await myLabDoc(req.user._id);
  const test = lab.tests.id(req.params.testId);
  if (!test) throw ApiError.notFound('Test not found');
  test.set(req.body);
  await lab.save();
  return sendSuccess(res, { message: 'Test updated', data: { test } });
});

// PATCH /api/v1/labs/catalog/:testId/toggle — soft-disable / re-enable.
export const toggleTest = asyncHandler(async (req, res) => {
  const lab = await myLabDoc(req.user._id);
  const test = lab.tests.id(req.params.testId);
  if (!test) throw ApiError.notFound('Test not found');
  test.isActive = !test.isActive;
  await lab.save();
  return sendSuccess(res, { message: test.isActive ? 'Test enabled' : 'Test hidden', data: { test } });
});

// DELETE /api/v1/labs/catalog/:testId — hard delete.
export const deleteTest = asyncHandler(async (req, res) => {
  const lab = await myLabDoc(req.user._id);
  const test = lab.tests.id(req.params.testId);
  if (!test) throw ApiError.notFound('Test not found');
  lab.tests.pull(req.params.testId);
  await lab.save();
  return sendSuccess(res, { message: 'Test removed', data: {} });
});
