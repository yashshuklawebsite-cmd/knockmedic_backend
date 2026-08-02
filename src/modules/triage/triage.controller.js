import TriageSession, { SEVERITIES } from './triageSession.model.js';
import AmbulanceProvider from '../ambulance/ambulanceProvider.model.js';
import { generateContent } from '../../config/gemini.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';

const SPECIALISTS = [
  'General Physician', 'Cardiologist', 'Dermatologist', 'Neurologist', 'Orthopedist',
  'Pediatrician', 'Psychiatrist', 'Gynecologist', 'ENT Specialist', 'Gastroenterologist',
  'Pulmonologist', 'Ophthalmologist', 'Other',
];

const SYSTEM_PROMPT = `You are a careful medical triage assistant for an Indian telehealth app.
The patient may write in English, Hindi, or any Indian regional language — understand all of them.
Assess the severity of the described symptoms and recommend a specialist.

Respond ONLY with a JSON object of this exact shape:
{"severity":"low|medium|emergency","recommendedSpecialist":"<one value>","reasoning":"<2-3 sentences in the SAME language the patient used>","suggestedQuestions":["short follow-up question", "..."]}

Rules:
- Use "emergency" for red-flag symptoms: chest pain/pressure, signs of stroke (face droop, weakness, slurred speech), severe breathing difficulty, uncontrolled bleeding, severe allergic reaction, suicidal intent, severe abdominal pain, or loss of consciousness.
- recommendedSpecialist MUST be one of: ${SPECIALISTS.join(', ')}.
- "suggestedQuestions" = 2-4 clarifying questions to refine the assessment (empty array if severity is emergency).
- Never give a definitive diagnosis; this is guidance to help the patient reach the right doctor.`;

const parseTriage = (text) => {
  let raw = (text || '').trim().replace(/^```json/i, '').replace(/^```/, '').replace(/```$/, '').trim();
  let obj;
  try { obj = JSON.parse(raw); } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    try { obj = m ? JSON.parse(m[0]) : null; } catch { obj = null; }
  }
  if (!obj) return null;
  const severity = SEVERITIES.includes(obj.severity) ? obj.severity : 'medium';
  const specialist = SPECIALISTS.includes(obj.recommendedSpecialist) ? obj.recommendedSpecialist : 'General Physician';
  return {
    severity,
    recommendedSpecialist: specialist,
    reasoning: typeof obj.reasoning === 'string' ? obj.reasoning : '',
    suggestedQuestions: Array.isArray(obj.suggestedQuestions) ? obj.suggestedQuestions.slice(0, 4).map(String) : [],
  };
};

// ─── POST /api/v1/triage/sessions ─────────────────────────────────────────────
export const startSession = asyncHandler(async (req, res) => {
  const session = await TriageSession.create({ userId: req.user._id, language: req.body.language || 'auto' });
  return sendSuccess(res, { statusCode: 201, message: 'Triage session started', data: { session } });
});

// ─── POST /api/v1/triage/sessions/:id/messages ────────────────────────────────
export const sendMessage = asyncHandler(async (req, res) => {
  const session = await TriageSession.findOne({ _id: req.params.id, userId: req.user._id });
  if (!session) throw ApiError.notFound('Triage session not found');
  if (session.status !== 'active') throw ApiError.badRequest(`This session is ${session.status} and cannot continue`);

  session.messages.push({ role: 'user', text: req.body.text });

  // Build conversation for Gemini (assistant turns are model turns).
  const contents = session.messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text }],
  }));

  const text = await generateContent({ systemInstruction: SYSTEM_PROMPT, contents, temperature: 0.2 });
  const triage = parseTriage(text);
  if (!triage) throw ApiError.badRequest('Could not interpret the AI response — please rephrase your symptoms');

  session.messages.push({ role: 'assistant', text: JSON.stringify(triage) });
  session.severity = triage.severity;
  session.specialistRecommended = triage.recommendedSpecialist;
  session.reasoning = triage.reasoning;
  session.suggestedQuestions = triage.suggestedQuestions;
  session.status = triage.severity === 'emergency' ? 'emergency' : 'active';
  await session.save();

  // Emergency routing: surface the SOS/ambulance flow instead of continuing.
  let emergency = null;
  if (triage.severity === 'emergency') {
    emergency = { isEmergency: true, action: { screen: 'AmbulanceScreen' }, message: 'These symptoms may be an emergency. Please seek immediate care.' };
  }

  return sendSuccess(res, {
    message: 'Triage assessment ready',
    data: {
      sessionId: session._id,
      triage,
      emergency,
      // Context the patient can attach when booking so the doctor sees it pre-consult.
      appointmentContext: {
        triageSessionId: String(session._id),
        severity: triage.severity,
        recommendedSpecialist: triage.recommendedSpecialist,
        summary: triage.reasoning,
      },
    },
  });
});

// ─── GET /api/v1/triage/sessions ──────────────────────────────────────────────
export const listSessions = asyncHandler(async (req, res) => {
  const sessions = await TriageSession.find({ userId: req.user._id })
    .sort({ createdAt: -1 }).limit(30)
    .select('severity specialistRecommended status language createdAt').lean();
  return sendSuccess(res, { data: { sessions } });
});

// ─── GET /api/v1/triage/sessions/:id ──────────────────────────────────────────
export const getSession = asyncHandler(async (req, res) => {
  const session = await TriageSession.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!session) throw ApiError.notFound('Triage session not found');
  return sendSuccess(res, { data: { session } });
});
