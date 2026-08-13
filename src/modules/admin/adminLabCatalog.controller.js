import Lab from '../lab/lab.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { buildPaginationMeta } from '../../utils/query.util.js';

/**
 * GET /api/v1/admin/lab-tests
 * Aggregates all lab tests across partner labs into a catalog list.
 */
export const getAdminLabTests = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, search, category } = req.query;

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;

  // Pipeline to unwind tests from all labs and group by test name
  const pipeline = [
    { $unwind: '$tests' },
    {
      $match: {
        'tests.isActive': { $ne: false },
        ...(category && category !== 'all' ? { 'tests.category': category } : {}),
        ...(search ? { 'tests.name': new RegExp(search, 'i') } : {}),
      },
    },
    {
      $group: {
        _id: '$tests.name',
        sampleId: { $first: '$tests._id' },
        name: { $first: '$tests.name' },
        code: { $first: '$tests.code' },
        category: { $first: '$tests.category' },
        description: { $first: '$tests.description' },
        sampleType: { $first: '$tests.sampleType' },
        fastingRequired: { $first: '$tests.fastingRequired' },
        reportTimeHours: { $first: '$tests.reportTimeHours' },
        offeringLabsCount: { $sum: 1 },
        minPrice: { $min: '$tests.price' },
        maxPrice: { $max: '$tests.price' },
        samplePrice: { $first: '$tests.price' },
      },
    },
    { $sort: { name: 1 } },
  ];

  const aggregated = await Lab.aggregate(pipeline);
  const total = aggregated.length;
  const paginated = aggregated.slice(skip, skip + limitNum);

  return sendSuccess(res, {
    message: 'Admin lab tests catalog fetched successfully',
    data: {
      tests: paginated,
      pagination: buildPaginationMeta(total, pageNum, limitNum),
    },
  });
});

/**
 * POST /api/v1/admin/lab-tests
 * Creates a new test entry across labs or in default labs.
 */
export const createAdminLabTest = asyncHandler(async (req, res) => {
  const {
    name,
    category = 'Blood',
    description = '',
    price,
    sampleType = 'Blood',
    fastingRequired = false,
    reportTimeHours = 24,
    labIds = [],
  } = req.body;

  if (!name || price === undefined || price < 0) {
    throw ApiError.badRequest('Test name and a valid positive price are required');
  }

  const testPayload = {
    name: name.trim(),
    category,
    description,
    price: Number(price),
    sampleType,
    fastingRequired: Boolean(fastingRequired),
    reportTimeHours: Number(reportTimeHours),
    isActive: true,
  };

  // If specific labIds provided, add to those labs. Otherwise, add to all active verified labs.
  const labFilter = labIds.length > 0 ? { _id: { $in: labIds } } : {};
  const targetLabs = await Lab.find(labFilter);

  if (targetLabs.length === 0) {
    throw ApiError.notFound('No target labs found to map this test');
  }

  let updatedCount = 0;
  for (const lab of targetLabs) {
    const existingTest = lab.tests.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
    if (!existingTest) {
      lab.tests.push(testPayload);
      await lab.save();
      updatedCount++;
    }
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: `Lab test '${name}' added to ${updatedCount} lab(s) successfully`,
    data: { test: testPayload, updatedLabsCount: updatedCount },
  });
});

/**
 * PATCH /api/v1/admin/lab-tests/:id
 * Updates test metadata across labs offering it.
 */
export const updateAdminLabTest = asyncHandler(async (req, res) => {
  const { testName } = req.params;
  const { name, category, description, sampleType, fastingRequired, reportTimeHours, price } = req.body;

  const labsWithTest = await Lab.find({ 'tests.name': testName });
  if (labsWithTest.length === 0) {
    throw ApiError.notFound('Test not found in lab catalog');
  }

  for (const lab of labsWithTest) {
    for (const t of lab.tests) {
      if (t.name === testName) {
        if (name) t.name = name.trim();
        if (category) t.category = category;
        if (description !== undefined) t.description = description;
        if (sampleType) t.sampleType = sampleType;
        if (fastingRequired !== undefined) t.fastingRequired = Boolean(fastingRequired);
        if (reportTimeHours !== undefined) t.reportTimeHours = Number(reportTimeHours);
        if (price !== undefined) t.price = Number(price);
      }
    }
    await lab.save();
  }

  return sendSuccess(res, {
    message: `Test metadata updated across ${labsWithTest.length} lab(s)`,
    data: { updatedLabsCount: labsWithTest.length },
  });
});

/**
 * DELETE /api/v1/admin/lab-tests/:id
 * Removes test from labs.
 */
export const deleteAdminLabTest = asyncHandler(async (req, res) => {
  const { testName } = req.params;

  const labsWithTest = await Lab.find({ 'tests.name': testName });
  if (labsWithTest.length === 0) {
    throw ApiError.notFound('Test not found');
  }

  for (const lab of labsWithTest) {
    lab.tests = lab.tests.filter((t) => t.name !== testName);
    await lab.save();
  }

  return sendSuccess(res, {
    message: `Test '${testName}' removed from ${labsWithTest.length} lab(s)`,
    data: { removedFromLabsCount: labsWithTest.length },
  });
});

/**
 * GET /api/v1/admin/labs
 * List partner labs.
 */
export const getAdminLabsList = asyncHandler(async (req, res) => {
  const labs = await Lab.find({ isActive: true })
    .select('name type email phone address verificationStatus isVerified tests')
    .lean();

  const formattedLabs = labs.map((l) => ({
    _id: l._id,
    name: l.name,
    type: l.type,
    email: l.email,
    phone: l.phone,
    city: l.address?.city || 'N/A',
    isVerified: l.isVerified,
    testsCount: l.tests?.length || 0,
  }));

  return sendSuccess(res, {
    message: 'Partner labs list fetched',
    data: { labs: formattedLabs },
  });
});

/**
 * GET /api/v1/admin/lab-tests/:id/pricing
 * Get pricing per lab for a specific test.
 */
export const getAdminTestPricing = asyncHandler(async (req, res) => {
  const { testName } = req.params;

  const labs = await Lab.find({ 'tests.name': testName })
    .select('name type address tests')
    .lean();

  const pricingList = labs.map((l) => {
    const t = l.tests.find((item) => item.name === testName);
    return {
      labId: l._id,
      labName: l.name,
      labType: l.type,
      city: l.address?.city || 'N/A',
      testId: t?._id,
      price: t?.price || 0,
      discountedPrice: t?.discountedPrice || null,
      isActive: t?.isActive ?? true,
    };
  });

  return sendSuccess(res, {
    message: `Pricing list fetched for test '${testName}'`,
    data: { testName, mappings: pricingList },
  });
});

/**
 * PATCH /api/v1/admin/lab-tests/:id/pricing
 * Update or add lab-specific price mapping.
 */
export const updateAdminTestPricing = asyncHandler(async (req, res) => {
  const { testName } = req.params;
  const { labId, price, discountedPrice, action = 'update' } = req.body;

  if (!labId) {
    throw ApiError.badRequest('labId is required');
  }

  const lab = await Lab.findById(labId);
  if (!lab) {
    throw ApiError.notFound('Lab not found');
  }

  if (action === 'unlink') {
    lab.tests = lab.tests.filter((t) => t.name !== testName);
    await lab.save();
    return sendSuccess(res, { message: `Unlinked test '${testName}' from lab '${lab.name}'` });
  }

  const existingTest = lab.tests.find((t) => t.name === testName);
  if (existingTest) {
    if (price !== undefined) existingTest.price = Number(price);
    if (discountedPrice !== undefined) existingTest.discountedPrice = discountedPrice ? Number(discountedPrice) : null;
  } else {
    // Add mapping
    lab.tests.push({
      name: testName,
      price: Number(price || 0),
      discountedPrice: discountedPrice ? Number(discountedPrice) : null,
      category: 'Other',
      sampleType: 'Blood',
      fastingRequired: false,
    });
  }

  await lab.save();

  return sendSuccess(res, {
    message: `Updated pricing for '${testName}' at lab '${lab.name}'`,
    data: { labId: lab._id, labName: lab.name, price: Number(price) },
  });
});
