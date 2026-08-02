export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

export const fromMinutes = (mins) =>
  `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

export const todayKey = () => new Date().toISOString().slice(0, 10);          // 'YYYY-MM-DD' (UTC)
export const nowMinutesUTC = () => { const d = new Date(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

export const dayNameFromKey = (dateKey) =>
  DAY_NAMES[new Date(`${dateKey}T00:00:00.000Z`).getUTCDay()];

// Generate labelled booking slots ("09:00-10:00", …) between open/close for a
// given slot duration. Used by lab availability + patient slot generation.
export const generateSlots = (openTime, closeTime, durationMin) => {
  const start = toMinutes(openTime);
  const end = toMinutes(closeTime);
  const dur = Number(durationMin) || 60;
  if (!(end > start) || dur <= 0) return [];
  const out = [];
  for (let cur = start; cur + dur <= end; cur += dur) {
    out.push(`${fromMinutes(cur)}-${fromMinutes(cur + dur)}`);
  }
  return out;
};

// Today's date as 'YYYY-MM-DD' in IST (KnockMedic operates in India).
export const todayKeyIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// Add N days to a 'YYYY-MM-DD' string → 'YYYY-MM-DD'.
export const addDaysKey = (dateKey, n) => {
  const d = new Date(`${dateKey}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// KnockMedic operates in IST. Doctor schedules and booking slots are IST
// wall-clock times ("12:20" = 12:20 PM IST). Build the true UTC instant by
// tagging the wall-clock with India's fixed +05:30 offset (India has no DST,
// so this offset is correct year-round). Storing with a bare "Z" here was the
// bug: it wrote 12:20 IST as 12:20 UTC, i.e. 5h30m too late.
export const IST_OFFSET = '+05:30';

export const scheduledAtFrom = (dateKey, startTime) =>
  new Date(`${dateKey}T${startTime}:00.000${IST_OFFSET}`);

/**
 * Build the bookable time slots for one day from a doctor's weekly schedule
 * entry, skipping the lunch/break window.
 */
export const generateDaySlots = (sched) => {
  if (!sched || !sched.isAvailable) return [];
  const dur   = sched.slotDurationMinutes || 30;
  const start = toMinutes(sched.startTime || '09:00');
  const end   = toMinutes(sched.endTime || '17:00');
  const bS = sched.breakStart ? toMinutes(sched.breakStart) : null;
  const bE = sched.breakEnd ? toMinutes(sched.breakEnd) : null;

  const slots = [];
  for (let cur = start; cur + dur <= end; cur += dur) {
    const s = cur, e = cur + dur;
    const inBreak = bS != null && bE != null && s < bE && e > bS;
    if (!inBreak) slots.push({ startTime: fromMinutes(s), endTime: fromMinutes(e) });
  }
  return slots;
};
