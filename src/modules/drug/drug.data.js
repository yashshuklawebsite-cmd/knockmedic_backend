// India brand → generic(s). Starter map; the real engineering is expanding this.
export const BRAND_TO_GENERIC = {
  crocin: ['paracetamol'], dolo: ['paracetamol'], calpol: ['paracetamol'], paracip: ['paracetamol'],
  combiflam: ['ibuprofen', 'paracetamol'], brufen: ['ibuprofen'], ibugesic: ['ibuprofen'],
  disprin: ['aspirin'], ecosprin: ['aspirin'], aspirin: ['aspirin'],
  augmentin: ['amoxicillin', 'clavulanate'], moxikind: ['amoxicillin'], amoxil: ['amoxicillin'],
  pan: ['pantoprazole'], pantop: ['pantoprazole'], omez: ['omeprazole'], razo: ['rabeprazole'],
  glycomet: ['metformin'], gluconorm: ['metformin'],
  warf: ['warfarin'], acitrom: ['acenocoumarol'],
  telma: ['telmisartan'], amlokind: ['amlodipine'], envas: ['enalapril'],
  zoloft: ['sertraline'], prozac: ['fluoxetine'],
  ultracet: ['tramadol', 'paracetamol'], tramazac: ['tramadol'],
  atorva: ['atorvastatin'], rosuvas: ['rosuvastatin'],
  azee: ['azithromycin'], clarithromycin: ['clarithromycin'],
  naprosyn: ['naproxen'],
};

// Authoritative interaction pairs (generic, lowercased). severity + plain-language note.
export const INTERACTIONS = [
  { a: 'warfarin', b: 'aspirin', severity: 'major', note: 'Markedly increased bleeding risk. Avoid combination or monitor INR closely.' },
  { a: 'warfarin', b: 'ibuprofen', severity: 'major', note: 'NSAIDs raise bleeding risk and can displace warfarin. Avoid.' },
  { a: 'warfarin', b: 'naproxen', severity: 'major', note: 'NSAIDs raise bleeding risk with warfarin. Avoid.' },
  { a: 'acenocoumarol', b: 'aspirin', severity: 'major', note: 'Additive anticoagulant/antiplatelet effect — high bleeding risk.' },
  { a: 'aspirin', b: 'ibuprofen', severity: 'moderate', note: 'Ibuprofen can blunt aspirin’s cardioprotection and add GI risk. Separate dosing.' },
  { a: 'ibuprofen', b: 'naproxen', severity: 'moderate', note: 'Two NSAIDs together increase GI bleeding and kidney risk. Avoid.' },
  { a: 'sertraline', b: 'ibuprofen', severity: 'moderate', note: 'SSRIs + NSAIDs increase GI bleeding risk.' },
  { a: 'fluoxetine', b: 'ibuprofen', severity: 'moderate', note: 'SSRIs + NSAIDs increase GI bleeding risk.' },
  { a: 'tramadol', b: 'sertraline', severity: 'major', note: 'Serotonin syndrome risk. Use caution / avoid.' },
  { a: 'tramadol', b: 'fluoxetine', severity: 'major', note: 'Serotonin syndrome risk. Use caution / avoid.' },
  { a: 'atorvastatin', b: 'clarithromycin', severity: 'major', note: 'Clarithromycin raises statin levels — myopathy/rhabdomyolysis risk.' },
  { a: 'enalapril', b: 'ibuprofen', severity: 'moderate', note: 'NSAIDs reduce ACE-inhibitor effect and can worsen kidney function.' },
  { a: 'telmisartan', b: 'ibuprofen', severity: 'moderate', note: 'NSAIDs reduce ARB effect and can worsen kidney function.' },
  { a: 'metformin', b: 'alcohol', severity: 'moderate', note: 'Increased lactic-acidosis risk. Limit alcohol.' },
  { a: 'amlodipine', b: 'clarithromycin', severity: 'moderate', note: 'Clarithromycin can increase amlodipine levels — hypotension risk.' },
];
