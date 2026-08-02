import https from 'https';
import config from './index.js';
import { ApiError } from '../utils/apiError.js';

export const isGeminiConfigured = () => !!config.gemini.apiKey;

export const ensureGeminiConfigured = (_req, _res, next) => {
  if (!isGeminiConfigured()) return next(new ApiError(503, 'AI triage is not configured. Set GEMINI_API_KEY.'));
  next();
};

// Call Gemini generateContent; returns the model's text (JSON string when responseMimeType is json).
export const generateContent = ({ systemInstruction, contents, temperature = 0.3, json = true }) =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify({
      ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
      contents,
      generationConfig: { temperature, ...(json ? { responseMimeType: 'application/json' } : {}) },
    });
    const path = `/v1beta/models/${config.gemini.model}:generateContent?key=${config.gemini.apiKey}`;
    const req = https.request({
      method: 'POST', host: 'generativelanguage.googleapis.com', path,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let j; try { j = JSON.parse(data); } catch { return reject(new ApiError(502, 'Invalid AI response')); }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          return resolve(j?.candidates?.[0]?.content?.parts?.[0]?.text || '');
        }
        return reject(new ApiError(res.statusCode === 400 ? 400 : 502, `AI error: ${j?.error?.message || 'request failed'}`));
      });
    });
    req.on('error', (e) => reject(new ApiError(502, `AI gateway error: ${e.message}`)));
    req.write(body);
    req.end();
  });
