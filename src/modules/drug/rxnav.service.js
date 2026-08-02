import https from 'https';
import logger from '../../utils/logger.js';

const getJson = (path) => new Promise((resolve) => {
  const req = https.get({ host: 'rxnav.nlm.nih.gov', path, timeout: 6000 }, (res) => {
    let data = '';
    res.on('data', (c) => { data += c; });
    res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
  });
  req.on('error', (e) => { logger.warn(`RxNav error: ${e.message}`); resolve(null); });
  req.on('timeout', () => { req.destroy(); resolve(null); });
});

// Normalize a drug name to an RxNorm concept id (best-effort; null if unreachable/unknown).
export const rxcuiFor = async (name) => {
  const json = await getJson(`/REST/rxcui.json?name=${encodeURIComponent(name)}&search=2`);
  return json?.idGroup?.rxnormId?.[0] || null;
};

// Best-effort RxNav interaction lookup (the public Interaction API may be retired;
// returns [] gracefully so the local authoritative dataset still drives safety).
export const rxnavInteractions = async (rxcuis = []) => {
  if (rxcuis.length < 2) return [];
  const json = await getJson(`/REST/interaction/list.json?rxcuis=${rxcuis.join('+')}`);
  const groups = json?.fullInteractionTypeGroup || [];
  const out = [];
  for (const g of groups) {
    for (const t of g.fullInteractionType || []) {
      for (const p of t.interactionPair || []) {
        out.push({ severity: (p.severity || 'unknown').toLowerCase(), note: p.description, source: 'rxnav' });
      }
    }
  }
  return out;
};
