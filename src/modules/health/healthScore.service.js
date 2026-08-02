// Pure, deterministic health-score engine over structured profile data.
// Starts at 100 and applies weighted penalties; clamps to 0-100.

const ageFrom = (dob) => {
  if (!dob) return null;
  const diff = Date.now() - new Date(dob).getTime();
  if (Number.isNaN(diff)) return null;
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
};

const bmiOf = (heightCm, weightKg) => {
  if (!heightCm || !weightKg) return null;
  const m = heightCm / 100;
  return +(weightKg / (m * m)).toFixed(1);
};

const band = (s) => (s >= 80 ? 'Excellent' : s >= 65 ? 'Good' : s >= 50 ? 'Fair' : 'Needs attention');

export const computeHealthScore = (user = {}) => {
  const m = user.medicalInfo || {};
  const age = ageFrom(user.dateOfBirth);
  const bmi = bmiOf(m.height, m.weight);
  const chronic = Array.isArray(m.chronicDiseases) ? m.chronicDiseases.filter(Boolean) : [];
  const allergies = Array.isArray(m.allergies) ? m.allergies.filter(Boolean) : [];
  const meds = Array.isArray(m.currentMeds) ? m.currentMeds.filter(Boolean) : [];

  let score = 100;
  const factors = [];
  const add = (name, penalty, detail, status) => { score -= penalty; factors.push({ name, penalty, detail, status }); };

  // BMI
  if (bmi != null) {
    if (bmi >= 30) add('BMI', 20, `BMI ${bmi} — obese range`, 'high');
    else if (bmi >= 25) add('BMI', 10, `BMI ${bmi} — overweight`, 'medium');
    else if (bmi < 18.5) add('BMI', 8, `BMI ${bmi} — underweight`, 'medium');
    else add('BMI', 0, `BMI ${bmi} — healthy`, 'good');
  } else {
    add('BMI', 4, 'Add height & weight for an accurate score', 'unknown');
  }

  // Age
  if (age != null) {
    if (age >= 60) add('Age', 10, `${age} yrs`, 'medium');
    else if (age >= 40) add('Age', 5, `${age} yrs`, 'low');
    else add('Age', 0, `${age} yrs`, 'good');
  }

  // Chronic conditions (cap -24)
  if (chronic.length) add('Chronic conditions', Math.min(chronic.length * 8, 24), `${chronic.length}: ${chronic.join(', ')}`, chronic.length >= 2 ? 'high' : 'medium');
  else add('Chronic conditions', 0, 'None recorded', 'good');

  // Polypharmacy (cap -6)
  if (meds.length >= 3) add('Medications', Math.min(meds.length * 2, 6), `${meds.length} ongoing medications`, 'medium');

  // Allergies (cap -6)
  if (allergies.length) add('Allergies', Math.min(allergies.length * 2, 6), `${allergies.length}: ${allergies.join(', ')}`, 'low');

  score = Math.max(0, Math.min(100, Math.round(score)));

  // Recommendations from the biggest drags
  const drags = factors.filter((f) => f.penalty > 0).sort((a, b) => b.penalty - a.penalty).slice(0, 3);
  const tips = {
    BMI: bmi >= 25 ? 'Aim for 30 min of activity daily and reduce refined carbs to move your BMI toward 18.5–24.9.' : 'Add nutrient-dense calories and strength training to reach a healthy BMI.',
    Age: 'Schedule an annual preventive health check to stay ahead of age-related risks.',
    'Chronic conditions': 'Keep up regular monitoring and medication adherence for your chronic condition(s).',
    Medications: 'Review your medications with a doctor to check for interactions and simplify your regimen.',
    Allergies: 'Keep your emergency contact and allergy list updated in your profile.',
  };
  const recommendations = drags.length
    ? drags.map((f) => tips[f.name]).filter(Boolean)
    : ['Great job — your indicators look healthy. Maintain your routine and stay hydrated.'];

  // Friendly deterministic summary (no LLM needed)
  const top = drags.map((f) => f.name).join(' and ');
  const summary = drags.length
    ? `Your health score is ${score}/100 (${band(score)}). ${top} ${drags.length > 1 ? 'are' : 'is'} the main factor${drags.length > 1 ? 's' : ''} pulling it down this month.`
    : `Your health score is ${score}/100 (${band(score)}). Your recorded indicators are all in a healthy range.`;

  return { score, band: band(score), age, bmi, factors, recommendations, summary };
};
