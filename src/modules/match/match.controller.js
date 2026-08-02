import Doctor from '../doctor/doctor.model.js';
import { sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

const PUBLIC = { isVerified: true, isActive: true };

// Explainable weighted scoring. Weights re-normalise when location is absent.
const WEIGHTS = { specialization: 30, distance: 25, rating: 20, experience: 10, language: 10, availability: 5 };

const scoreDoctor = (doc, { specialization, language, maxDistance, hasGeo }) => {
  const factors = [];
  let score = 0;
  let max = 0;

  // Specialization
  max += WEIGHTS.specialization;
  if (specialization) {
    const hit = doc.specialization === specialization;
    const pts = hit ? WEIGHTS.specialization : 0;
    score += pts;
    factors.push({ name: 'Specialization match', impact: pts, detail: hit ? `Matches ${specialization}` : `Different specialty (${doc.specialization})` });
  } else {
    score += WEIGHTS.specialization; // no preference → full credit
  }

  // Distance (only when geo provided)
  if (hasGeo) {
    max += WEIGHTS.distance;
    const d = doc.distanceMeters ?? maxDistance;
    const closeness = Math.max(0, 1 - d / maxDistance);
    const pts = Math.round(closeness * WEIGHTS.distance);
    score += pts;
    factors.push({ name: 'Proximity', impact: pts, detail: `${(d / 1000).toFixed(1)} km away` });
  }

  // Rating
  max += WEIGHTS.rating;
  const ratingPts = Math.round(((doc.averageRating || 0) / 5) * WEIGHTS.rating);
  score += ratingPts;
  factors.push({ name: 'Rating', impact: ratingPts, detail: `${(doc.averageRating || 0).toFixed(1)} ★ (${doc.totalReviews || 0} reviews)` });

  // Experience
  max += WEIGHTS.experience;
  const expPts = Math.round((Math.min(doc.experience || 0, 20) / 20) * WEIGHTS.experience);
  score += expPts;
  factors.push({ name: 'Experience', impact: expPts, detail: `${doc.experience || 0} yrs` });

  // Language
  max += WEIGHTS.language;
  if (language) {
    const hit = Array.isArray(doc.languages) && doc.languages.some((l) => l.toLowerCase() === language.toLowerCase());
    const pts = hit ? WEIGHTS.language : 0;
    score += pts;
    factors.push({ name: 'Language', impact: pts, detail: hit ? `Speaks ${language}` : `${language} not listed` });
  } else {
    score += WEIGHTS.language;
  }

  // Availability
  max += WEIGHTS.availability;
  const availPts = doc.acceptingAppointments !== false ? WEIGHTS.availability : 0;
  score += availPts;
  factors.push({ name: 'Availability', impact: availPts, detail: doc.acceptingAppointments !== false ? 'Accepting appointments' : 'Not accepting now' });

  return { matchScore: Math.round((score / max) * 100), factors };
};

// ─── GET /api/v1/match/doctors ────────────────────────────────────────────────
export const matchDoctors = asyncHandler(async (req, res) => {
  const { longitude, latitude, specialization, language, mode, maxFee, maxDistance, limit } = req.query;
  const hasGeo = longitude != null && latitude != null;

  const query = { ...PUBLIC };
  if (specialization) query.specialization = specialization;
  if (mode) query[`consultationModes.${mode}`] = true;
  if (maxFee != null) query['fees.clinic'] = { $lte: maxFee };

  const FIELDS = 'name specialization profilePhoto clinicName clinicAddress languages experience averageRating totalReviews fees consultationModes acceptingAppointments location';

  let docs;
  if (hasGeo) {
    docs = await Doctor.aggregate([
      { $geoNear: { near: { type: 'Point', coordinates: [longitude, latitude] }, distanceField: 'distanceMeters', maxDistance, query, spherical: true } },
      { $limit: 60 },
      { $project: { name: 1, specialization: 1, profilePhoto: 1, clinicName: 1, clinicAddress: 1, languages: 1, experience: 1, averageRating: 1, totalReviews: 1, fees: 1, consultationModes: 1, acceptingAppointments: 1, location: 1, distanceMeters: 1 } },
    ]);
  } else {
    docs = await Doctor.find(query).select(FIELDS).limit(60).lean();
  }

  const ranked = docs
    .map((d) => ({ ...d, ...scoreDoctor(d, { specialization, language, maxDistance, hasGeo }) }))
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, limit);

  return sendSuccess(res, {
    message: 'Matched doctors ranked by fit',
    data: { criteria: { specialization, language, mode, hasLocation: hasGeo }, results: ranked },
  });
});
