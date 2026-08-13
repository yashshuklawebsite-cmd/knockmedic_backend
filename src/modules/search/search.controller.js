import Doctor from '../doctor/doctor.model.js';
import Hospital from '../hospital/hospital.model.js';
import Lab from '../lab/lab.model.js';
import { sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { escapeRegex } from '../../utils/query.util.js';

// Only verified + active records are searchable.
const PUBLIC = { isVerified: true, isActive: true };

const searchDoctors = (rx, limit) => {
  const limitNum = parseInt(limit, 10) || 20;
  return Doctor.find({ ...PUBLIC, $or: [{ name: rx }, { specialization: rx }, { clinicName: rx }] })
    .select('name specialization profilePhoto clinicName experience averageRating totalReviews fees consultationModes')
    .sort({ averageRating: -1 })
    .limit(limitNum)
    .lean();
};

const searchHospitals = (rx, limit) => {
  const limitNum = parseInt(limit, 10) || 20;
  return Hospital.find({ ...PUBLIC, $or: [{ name: rx }, { type: rx }, { specialties: rx }, { 'address.city': rx }] })
    .select(
      'name type logo address averageRating totalReviews emergencyAvailable specialties bedCount icuBeds ambulanceCount ambulanceAvailable offersLabServices timings location'
    )
    .sort({ averageRating: -1 })
    .limit(limitNum)
    .lean();
};

// ─── Unified Lab & Diagnostic Search (PRD Section 7.7 & Part B Option 1) ─────
// Merges standalone labs and accredited hospital diagnostic catalogs in parallel
const searchLabs = async (rx, limit) => {
  const limitNum = parseInt(limit, 10) || 20;

  const [standaloneLabs, hospitalDiagnostics] = await Promise.all([
    // 1. Standalone diagnostic centers
    Lab.find({
      ...PUBLIC,
      $or: [{ name: rx }, { type: rx }, { 'address.city': rx }, { 'tests.name': rx }],
    })
      .select('name type logo address location averageRating totalReviews homeCollectionAvailable accreditations tests')
      .lean(),

    // 2. Hospitals offering accredited lab diagnostic catalogs
    Hospital.find({
      ...PUBLIC,
      offersLabServices: true,
      $or: [{ name: rx }, { type: rx }, { 'address.city': rx }, { 'labTestCatalog.name': rx }],
    })
      .select('name type logo address location averageRating totalReviews offersLabServices labTestCatalog')
      .lean(),
  ]);

  const normalizedResults = [];

  // Normalize standalone lab tests
  for (const lab of standaloneLabs) {
    const isLabMatch = rx.test(lab.name) || rx.test(lab.type || '') || rx.test(lab.address?.city || '');
    const activeTests = (lab.tests || []).filter((t) => t.isActive !== false);

    const matchingTests = activeTests.filter((t) => rx.test(t.name) || isLabMatch);

    if (matchingTests.length > 0) {
      for (const t of matchingTests) {
        normalizedResults.push({
          source: 'standalone_lab',
          providerId: lab._id,
          providerName: lab.name,
          testId: t._id,
          testName: t.name,
          price: t.price,
          discountedPrice: t.discountedPrice || null,
          category: t.category || 'Other',
          turnaroundTime: t.reportTimeHours ? `${t.reportTimeHours} hours` : '24 hours',
          fastingRequired: Boolean(t.fastingRequired),
          homeCollectionAvailable: Boolean(t.homeCollectionAvailable ?? lab.homeCollectionAvailable),
          location: lab.location,
          address: lab.address,
          averageRating: lab.averageRating || 0,
          totalReviews: lab.totalReviews || 0,
        });
      }
    } else if (isLabMatch) {
      // If lab matched by name/city but has no tests subdocument
      normalizedResults.push({
        source: 'standalone_lab',
        providerId: lab._id,
        providerName: lab.name,
        testId: null,
        testName: lab.name,
        price: 0,
        discountedPrice: null,
        category: lab.type || 'Diagnostic Lab',
        turnaroundTime: '24 hours',
        fastingRequired: false,
        homeCollectionAvailable: Boolean(lab.homeCollectionAvailable),
        location: lab.location,
        address: lab.address,
        averageRating: lab.averageRating || 0,
        totalReviews: lab.totalReviews || 0,
      });
    }
  }

  // Normalize hospital diagnostic catalog tests
  for (const hosp of hospitalDiagnostics) {
    const isHospMatch = rx.test(hosp.name) || rx.test(hosp.type || '') || rx.test(hosp.address?.city || '');
    const activeTests = (hosp.labTestCatalog || []).filter((t) => t.isActive !== false);

    // Only include specific matching tests (or active tests if hospital matched directly)
    const matchingTests = activeTests.filter((t) => rx.test(t.name) || isHospMatch);

    for (const t of matchingTests) {
      normalizedResults.push({
        source: 'hospital_lab',
        providerId: hosp._id,
        providerName: hosp.name,
        testId: t._id,
        testName: t.name,
        price: t.price,
        discountedPrice: null,
        category: t.category || 'Other',
        turnaroundTime: t.turnaroundTime || '24 hours',
        fastingRequired: Boolean(t.fastingRequired),
        homeCollectionAvailable: false,
        location: hosp.location,
        address: hosp.address,
        averageRating: hosp.averageRating || 0,
        totalReviews: hosp.totalReviews || 0,
      });
    }
  }

  // Sort by rating (descending) and apply limit across merged results
  normalizedResults.sort((a, b) => (b.averageRating || 0) - (a.averageRating || 0));

  return normalizedResults.slice(0, limitNum);
};

// ─── GET /api/v1/search ───────────────────────────────────────────────────────
// Unified search across Doctors, Hospitals, and Labs. With ?type= scopes to one.
export const unifiedSearch = asyncHandler(async (req, res) => {
  const { q = '', type, limit } = req.query;
  const rx = new RegExp(escapeRegex(q), 'i');
  const want = (t) => !type || type === t;

  const [doctorsRaw, hospitalsRaw, labsRaw] = await Promise.all([
    want('doctors')   ? searchDoctors(rx, limit)   : [],
    want('hospitals') ? searchHospitals(rx, limit) : [],
    want('labs')      ? searchLabs(rx, limit)      : [],
  ]);

  const tag = (arr, kind) => arr.map((x) => ({ ...x, kind }));
  const doctors   = tag(doctorsRaw, 'doctor');
  const hospitals = tag(hospitalsRaw, 'hospital');
  const labs      = tag(labsRaw, 'lab');

  const counts = { doctors: doctors.length, hospitals: hospitals.length, labs: labs.length };
  const total = counts.doctors + counts.hospitals + counts.labs;

  return sendSuccess(res, {
    message: total === 0 ? 'No results found' : 'Search results',
    data: { query: q, total, counts, results: { doctors, hospitals, labs } },
  });
});
