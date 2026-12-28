/**
 * Which tube a test named in free text needs, so a doctor's "Investigations"
 * become samples to collect. Anything not listed here (scans, unusual tests)
 * is left for the doctor to arrange.
 */
export interface Tube {
  department: string;
  specimen: string;
  container: string;
}

const EDTA = 'EDTA (lavender)';
const SST = 'Plain / SST (red / gold)';
const blood = (container: string, department = 'haematology'): Tube => ({
  department,
  specimen: 'blood',
  container,
});
const serum = (department = 'biochemistry'): Tube => ({
  department,
  specimen: 'serum',
  container: SST,
});

const TESTS: [RegExp, string, Tube][] = [
  [/\b(cbc|complete blood count|ha?emogram)\b/i, 'CBC', blood(EDTA)],
  [/\besr\b/i, 'ESR', blood(EDTA)],
  [/\b(hba1c|glycated|glycosylated)/i, 'HbA1c', blood(EDTA, 'biochemistry')],
  [
    /\b(pt[ /-]*inr|prothrombin|\binr\b)/i,
    'PT/INR',
    blood('Citrate (light blue)'),
  ],
  [/\b(blood group|group (&|and) rh)\b/i, 'Blood group & Rh', blood(EDTA)],
  [/\b(fbs|fasting (blood )?(sugar|glucose))\b/i, 'FBS', serum()],
  [/\b(rbs|random (blood )?(sugar|glucose))\b/i, 'RBS', serum()],
  [/\b(lft|liver function)/i, 'LFT', serum()],
  [
    /\b(rft|kft|renal function|kidney function|creatinine|urea)\b/i,
    'RFT',
    serum(),
  ],
  [/\b(electrolytes?|sodium|potassium)\b/i, 'Electrolytes', serum()],
  [/\b(lipid|cholesterol)/i, 'Lipid profile', serum()],
  [/\btroponin/i, 'Troponin I', serum()],
  [/\bcrp\b/i, 'CRP', serum()],
  [/\b(tsh|thyroid)/i, 'Thyroid profile', serum()],
  [/\bdengue/i, 'Dengue NS1 / IgM', serum('serology')],
  [/\bmalaria/i, 'Malaria antigen', blood(EDTA, 'serology')],
  [/\bwidal\b/i, 'Widal', serum('serology')],
  [
    /\burine (culture|c\/s)/i,
    'Urine culture',
    {
      department: 'microbiology',
      specimen: 'urine',
      container: 'Sterile container',
    },
  ],
  [
    /\burine (r\/?[em]|routine)/i,
    'Urine routine',
    {
      department: 'clinical_pathology',
      specimen: 'urine',
      container: 'Clean container',
    },
  ],
];

/** One entry per tube, with the tests that share it. */
export function tubesFor(
  investigations: string[],
): (Tube & { tests: string[] })[] {
  const out = new Map<string, Tube & { tests: string[] }>();
  for (const line of investigations)
    for (const [re, name, tube] of TESTS) {
      if (!re.test(line)) continue;
      const key = `${tube.department}|${tube.container}`;
      const entry = out.get(key) ?? { ...tube, tests: [] };
      if (!entry.tests.includes(name)) entry.tests.push(name);
      out.set(key, entry);
    }
  return [...out.values()];
}
