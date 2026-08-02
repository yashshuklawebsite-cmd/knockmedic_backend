import Doctor from '../doctor/doctor.model.js';
import Hospital from '../hospital/hospital.model.js';
import Lab from '../lab/lab.model.js';
import { sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { escapeRegex } from '../../utils/query.util.js';

// Only verified + active records are searchable.
const PUBLIC = { isVerified: true, isActive: true };

const searchDoctors = (rx, limit) =>
  Doctor.find({ ...PUBLIC, $or: [{ name: rx }, { specialization: rx }, { clinicName: rx }] })
    .select('name specialization profilePhoto clinicName experience averageRating totalReviews fees consultationModes')
    .sort({ averageRating: -1 }).limit(limit).lean();

const searchHospitals = (rx, limit) =>
  Hospital.find({ ...PUBLIC, $or: [{ name: rx }, { type: rx }, { specialties: rx }, { 'address.city': rx }] })
    .select('name type logo address averageRating totalReviews emergencyAvailable specialties')
    .sort({ averageRating: -1 }).limit(limit).lean();

const searchLabs = (rx, limit) =>
  Lab.find({ ...PUBLIC, $or: [{ name: rx }, { type: rx }, { 'address.city': rx }, { 'tests.name': rx }] })
    .select('name type logo address averageRating totalReviews homeCollectionAvailable accreditations')
    .sort({ averageRating: -1 }).limit(limit).lean();

// ─── GET /api/v1/search ───────────────────────────────────────────────────────
// Unified search. With ?type= it scopes to one collection; otherwise searches all.
export const unifiedSearch = asyncHandler(async (req, res) => {
  const { q, type, limit } = req.query;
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
