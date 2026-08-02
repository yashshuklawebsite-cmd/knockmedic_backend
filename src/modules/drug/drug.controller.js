import Prescription from '../prescription/prescription.model.js';
import { BRAND_TO_GENERIC, INTERACTIONS } from './drug.data.js';
import { rxcuiFor, rxnavInteractions } from './rxnav.service.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

const DISCLAIMER = 'Automated screening for awareness only — always confirm with your doctor or pharmacist.';

// "Combiflam 400mg" → "combiflam" → ['ibuprofen','paracetamol']
const toGenerics = (raw) => {
  const key = String(raw).toLowerCase().replace(/[0-9].*$/, '').replace(/[^a-z\s-]/g, '').trim().split(/\s+/)[0];
  return BRAND_TO_GENERIC[key] || [key];
};

const localPairs = (generics) => {
  const set = new Set(generics);
  const hits = [];
  for (const r of INTERACTIONS) {
    if (set.has(r.a) && set.has(r.b)) hits.push({ drugs: [r.a, r.b], severity: r.severity, note: r.note, source: 'knockmedic-db' });
  }
  return hits;
};

const runCheck = async (drugNames) => {
  const normalized = [];
  const allGenerics = [];
  for (const name of drugNames) {
    const generics = toGenerics(name);
    allGenerics.push(...generics);
    // RxNorm id is best-effort (network); never blocks the safety result.
    const rxcui = await rxcuiFor(generics[0]).catch(() => null);
    normalized.push({ input: name, generics, rxcui });
  }

  const local = localPairs([...new Set(allGenerics)]);
  const rxcuis = normalized.map((n) => n.rxcui).filter(Boolean);
  const remote = await rxnavInteractions(rxcuis).catch(() => []);

  const interactions = [...local, ...remote];
  const highest = interactions.some((i) => i.severity === 'major')
    ? 'major' : interactions.some((i) => i.severity === 'moderate') ? 'moderate' : interactions.length ? 'minor' : 'none';

  return { normalized, interactions, count: interactions.length, highestSeverity: highest, disclaimer: DISCLAIMER };
};

// ─── POST /api/v1/drug-check ──────────────────────────────────────────────────
export const checkDrugs = asyncHandler(async (req, res) => {
  const drugs = Array.isArray(req.body.drugs) ? req.body.drugs.filter((d) => typeof d === 'string' && d.trim()) : [];
  if (drugs.length < 2) throw ApiError.badRequest('Provide at least two drug names to check interactions');
  const result = await runCheck(drugs.slice(0, 15));
  return sendSuccess(res, { message: 'Interaction screening complete', data: result });
});

// ─── POST /api/v1/drug-check/prescription/:id ─────────────────────────────────
export const checkPrescription = asyncHandler(async (req, res) => {
  const rx = await Prescription.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!rx) throw ApiError.notFound('Prescription not found');
  const drugs = (rx.medicines || []).map((m) => m.name).filter(Boolean);
  if (drugs.length < 2) {
    return sendSuccess(res, { message: 'Not enough medicines to screen', data: { normalized: [], interactions: [], count: 0, highestSeverity: 'none', disclaimer: DISCLAIMER } });
  }
  const result = await runCheck(drugs.slice(0, 15));
  return sendSuccess(res, { message: 'Prescription screened', data: result });
});
