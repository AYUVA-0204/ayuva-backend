/**
 * The standard hospital departments and doctors' specializations, and how a
 * typed name is matched to them. One list for the partner portal's pickers,
 * department analytics and the patient app's search filters.
 */

export const DEPARTMENT_GROUPS = [
  {
    label: 'Medicine & medical super-specialties',
    names: [
      'General Medicine (Internal Medicine)',
      'Family Medicine',
      'Cardiology',
      'Electrophysiology & Arrhythmia',
      'Neurology',
      'Stroke & Neuro-Rehabilitation',
      'Gastroenterology & Hepatology',
      'Medical Endoscopy',
      'Nephrology',
      'Dialysis Unit (Haemodialysis & Peritoneal)',
      'Pulmonology & Respiratory Medicine',
      'Sleep Medicine',
      'Endocrinology & Diabetology',
      'Rheumatology & Clinical Immunology',
      'Allergy & Asthma Care',
      'Medical Oncology',
      'Haematology & Bone Marrow Transplant',
      'Dermatology, Venereology & Cosmetology',
      'Psychiatry & Behavioural Health',
      'Clinical Psychology & Counselling',
      'Addiction & De-Addiction Medicine',
      'Infectious Diseases & Tropical Medicine',
      'Geriatrics & Elderly Care',
      'Medical Genetics & Genomics',
    ],
  },
  {
    label: 'Surgery & surgical super-specialties',
    names: [
      'General Surgery',
      'Laparoscopic & Minimal Access Surgery',
      'Cardiothoracic & Vascular Surgery (CTVS)',
      'Vascular & Endovascular Surgery',
      'Neurosurgery',
      'Spine Surgery',
      'Orthopaedics & Trauma Surgery',
      'Joint Replacement & Arthroplasty',
      'Sports Medicine & Arthroscopy',
      'Hand & Microvascular Surgery',
      'Urology & Andrology',
      'Renal Transplant Unit',
      'Hepatobiliary & Liver Transplant Surgery',
      'Surgical Gastroenterology',
      'Colorectal Surgery',
      'Bariatric & Metabolic Surgery',
      'Surgical Oncology',
      'Breast & Endocrine Surgery',
      'Plastic, Reconstructive & Cosmetic Surgery',
      'Burns & Wound Care Unit',
      'ENT (Otorhinolaryngology & Head-Neck Surgery)',
      'Ophthalmology & Vitreoretinal Surgery',
      'Dental, Oral & Maxillofacial Surgery',
    ],
  },
  {
    label: "Women's health, maternity & paediatrics",
    names: [
      'Obstetrics & Gynaecology (OBG)',
      'High-Risk Pregnancy & Maternal-Fetal Medicine',
      'Early Pregnancy Assessment Unit (EPAU)',
      'IVF, Fertility & Assisted Reproduction',
      'Urogynaecology & Pelvic Floor Clinic',
      'Paediatrics',
      'Neonatology & NICU',
      'Paediatric Intensive Care Unit (PICU)',
      'Paediatric Surgery',
      'Paediatric Cardiology & Neurology',
      'Adolescent & Young Adult Health',
    ],
  },
  {
    label: 'Emergency, critical care & operating theatres',
    names: [
      'Emergency & Trauma Medicine (Casualty / A&E)',
      'Acute Medical Assessment Unit (AMU)',
      'Same-Day Emergency Care (SDEC)',
      'Intensive Care Unit (Medical ICU / MICU)',
      'Surgical Intensive Care Unit (SICU)',
      'Coronary Care Unit (CCU / Cardiac ICU)',
      'Neuro Intensive Care Unit (Neuro ICU)',
      'High Dependency Unit (HDU / Step-Down)',
      'Operating Theatres (Main OT Complex)',
      'Day-Care & Ambulatory Surgery Unit',
      'Anaesthesiology & Pain Medicine',
    ],
  },
  {
    label: 'Diagnostics, imaging, radiation & blood services',
    names: [
      'Radiology & Diagnostic Imaging (X-Ray, Ultrasound, CT, MRI)',
      'Interventional Radiology',
      'Nuclear Medicine & PET-CT',
      'Radiation Oncology & Radiotherapy',
      'Clinical Pathology & Biochemistry',
      'Hematopathology & Coagulation Lab',
      'Histopathology & Cytopathology',
      'Microbiology & Serology',
      'Molecular Diagnostics & Cytogenetics',
      'Transfusion Medicine & Blood Bank',
      'Non-Invasive Cardiology Lab (ECG, Echo, TMT, Holter)',
      'Clinical Neurophysiology Lab (EEG, EMG, NCV)',
      'Pulmonary Function Lab (PFT & Bronchoscopy)',
    ],
  },
  {
    label: 'Allied health, rehabilitation & integrative medicine',
    names: [
      'Physiotherapy & Physical Rehabilitation',
      'Occupational Therapy',
      'Audiology & Speech-Language Pathology',
      'Prosthetics, Orthotics & Diabetic Foot Care',
      'Clinical Nutrition & Dietetics',
      'Palliative Care & Hospice Medicine',
      'Lymphoedema & Chronic Pain Rehabilitation',
      'Preventive Health & Executive Checkup Lounge',
      'Ayurveda & Panchakarma',
      'Integrative & Holistic Medicine (AYUSH)',
      'Home Healthcare & Hospital-at-Home',
    ],
  },
  {
    label: 'Hospital operations & administration',
    names: [
      'Pharmacy & Clinical Pharmacology',
      'Nursing Administration',
      'Outpatient Department (OPD) & Front Office',
      'Inpatient Admissions & Discharge Lounge',
      'Billing, Accounts & Finance',
      'Insurance, TPA & Corporate Desk',
      'Central Sterile Supply Department (CSSD)',
      'Infection Prevention & Control (IPC)',
      'Quality Assurance & Accreditation (NABH / JCI / CQC)',
      'Medical Records Department (MRD) & Coding',
      'Biomedical Engineering & Facility Maintenance',
      'Human Resources, Security & Support Services',
    ],
  },
];

export const STANDARD_DEPARTMENTS = DEPARTMENT_GROUPS.flatMap((g) => g.names);

/** Each specialization, in the order it's offered, with the department it belongs to. */
export const SPECIALIZATIONS = [
  {
    name: 'General Physician',
    department: 'General Medicine (Internal Medicine)',
  },
  { name: 'Family Physician', department: 'Family Medicine' },
  { name: 'Cardiologist', department: 'Cardiology' },
  { name: 'Interventional Cardiologist', department: 'Cardiology' },
  {
    name: 'Cardiothoracic Surgeon',
    department: 'Cardiothoracic & Vascular Surgery (CTVS)',
  },
  { name: 'Neurologist', department: 'Neurology' },
  { name: 'Neurosurgeon', department: 'Neurosurgery' },
  { name: 'Orthopaedic Surgeon', department: 'Orthopaedics & Trauma Surgery' },
  { name: 'Spine Surgeon', department: 'Spine Surgery' },
  {
    name: 'Obstetrician & Gynaecologist',
    department: 'Obstetrics & Gynaecology (OBG)',
  },
  {
    name: 'Fertility / IVF Specialist',
    department: 'IVF, Fertility & Assisted Reproduction',
  },
  { name: 'Paediatrician', department: 'Paediatrics' },
  { name: 'Neonatologist', department: 'Neonatology & NICU' },
  { name: 'Nephrologist', department: 'Nephrology' },
  { name: 'Urologist', department: 'Urology & Andrology' },
  { name: 'Gastroenterologist', department: 'Gastroenterology & Hepatology' },
  { name: 'Pulmonologist', department: 'Pulmonology & Respiratory Medicine' },
  { name: 'Oncologist', department: 'Medical Oncology' },
  {
    name: 'Dermatologist',
    department: 'Dermatology, Venereology & Cosmetology',
  },
  {
    name: 'Ophthalmologist',
    department: 'Ophthalmology & Vitreoretinal Surgery',
  },
  {
    name: 'ENT Surgeon',
    department: 'ENT (Otorhinolaryngology & Head-Neck Surgery)',
  },
  { name: 'Psychiatrist', department: 'Psychiatry & Behavioural Health' },
  { name: 'Endocrinologist', department: 'Endocrinology & Diabetology' },
  { name: 'Diabetologist', department: 'Endocrinology & Diabetology' },
  { name: 'Rheumatologist', department: 'Rheumatology & Clinical Immunology' },
  { name: 'Dentist', department: 'Dental, Oral & Maxillofacial Surgery' },
  {
    name: 'Physiotherapist',
    department: 'Physiotherapy & Physical Rehabilitation',
  },
  {
    name: 'Emergency Physician',
    department: 'Emergency & Trauma Medicine (Casualty / A&E)',
  },
  {
    name: 'Intensivist',
    department: 'Intensive Care Unit (Medical ICU / MICU)',
  },
  { name: 'Anaesthesiologist', department: 'Anaesthesiology & Pain Medicine' },
  {
    name: 'Radiologist',
    department: 'Radiology & Diagnostic Imaging (X-Ray, Ultrasound, CT, MRI)',
  },
  { name: 'Pathologist', department: 'Clinical Pathology & Biochemistry' },
  {
    name: 'Ayurvedic Physician',
    department: 'Ayurveda & Panchakarma',
  },
];
export const SPECIALIZATION_NAMES = SPECIALIZATIONS.map((s) => s.name);

/** The departments patients look for: not the billing desk or medical records. */
const PATIENT_DEPARTMENTS = [
  ...new Set([
    ...DEPARTMENT_GROUPS.slice(0, 3).flatMap((g) => g.names),
    ...DEPARTMENT_GROUPS[5].names,
    ...SPECIALIZATIONS.map((s) => s.department),
  ]),
];

/** Other words staff type for a department, or patients search it by. */
const ALSO: Record<string, string[]> = {
  'General Medicine (Internal Medicine)': [
    'Medicine',
    'Internal Medicine',
    'General',
    'Physician',
    'Doctor',
    'General Practice',
    'GP',
  ],
  'Family Medicine': ['Family Doctor', 'Family Practice'],
  'General Surgery': ['Surgery', 'Surgeon', 'General Surgeon'],
  Cardiology: ['Cardio', 'Cardiac', 'Heart'],
  'Cardiothoracic & Vascular Surgery (CTVS)': [
    'CTVS',
    'Cardiac Surgery',
    'Cardiac Surgeon',
    'Heart Surgery',
    'Heart Surgeon',
    'Thoracic Surgery',
  ],
  Neurology: ['Neuro', 'Brain', 'Nerve'],
  Neurosurgery: ['Brain Surgery', 'Brain Surgeon'],
  'Orthopaedics & Trauma Surgery': ['Ortho', 'Orthopaedic', 'Bone'],
  'Spine Surgery': ['Spine'],
  'Obstetrics & Gynaecology (OBG)': [
    'Gynaecology',
    'Gynaecologist',
    'Gynae',
    'Obstetrics',
    'Obstetrician',
    'OBGYN',
    'OBG',
    'Maternity',
    'Pregnancy',
  ],
  'IVF, Fertility & Assisted Reproduction': [
    'IVF',
    'Fertility',
    'Infertility',
    'Reproductive Medicine',
  ],
  Paediatrics: ['Paediatric', 'Child', 'Children'],
  'Neonatology & NICU': ['Newborn', 'NICU'],
  Nephrology: ['Kidney', 'Renal'],
  'Gastroenterology & Hepatology': ['Gastro', 'Stomach', 'Liver'],
  'Pulmonology & Respiratory Medicine': [
    'Chest',
    'Lung',
    'Respiratory',
    'Respiratory Medicine',
    'Chest Medicine',
  ],
  'Medical Oncology': ['Cancer', 'Onco', 'Chemotherapy'],
  'Dermatology, Venereology & Cosmetology': ['Skin', 'Derma'],
  'Ophthalmology & Vitreoretinal Surgery': ['Eye', 'Opthalmology'],
  'ENT (Otorhinolaryngology & Head-Neck Surgery)': [
    'Ear Nose Throat',
    'Ear Nose & Throat',
    'Otorhinolaryngology',
  ],
  'Psychiatry & Behavioural Health': ['Mental Health'],
  'Endocrinology & Diabetology': [
    'Endocrinology',
    'Diabetology',
    'Diabetes',
    'Thyroid',
  ],
  'Rheumatology & Clinical Immunology': ['Arthritis'],
  'Haematology & Bone Marrow Transplant': ['Haematologist'],
  'Plastic, Reconstructive & Cosmetic Surgery': [
    'Plastic Surgery',
    'Plastic Surgeon',
    'Cosmetic Surgery',
  ],
  'Dental, Oral & Maxillofacial Surgery': [
    'Dental',
    'Dentistry',
    'Teeth',
    'Maxillofacial Surgery',
  ],
  'Physiotherapy & Physical Rehabilitation': [
    'Physiotherapy',
    'Physio',
    'Rehabilitation',
    'Rehab',
  ],
  'Clinical Nutrition & Dietetics': [
    'Nutrition',
    'Nutritionist',
    'Dietetics',
    'Dietitian',
    'Dietician',
    'Diet',
  ],
  'Ayurveda & Panchakarma': ['Ayurveda', 'Ayurvedic'],
  'Emergency & Trauma Medicine (Casualty / A&E)': [
    'Emergency',
    'Emergency Medicine',
    'Emergency & Trauma',
    'ER',
    'Casualty',
    'Trauma',
  ],
  'Intensive Care Unit (Medical ICU / MICU)': [
    'ICU',
    'Critical Care',
    'Intensive Care',
    'Intensive Care Unit',
  ],
  'Anaesthesiology & Pain Medicine': [
    'Anaesthesia',
    'Anaesthetist',
    'Anaesthetics',
  ],
  'Radiology & Diagnostic Imaging (X-Ray, Ultrasound, CT, MRI)': [
    'Radiology',
    'Imaging',
    'X-Ray',
  ],
  'Clinical Pathology & Biochemistry': [
    'Pathology',
    'Laboratory',
    'Lab',
    'Lab Medicine',
  ],
  'Transfusion Medicine & Blood Bank': ['Blood Bank', 'Transfusion Medicine'],
  'Pharmacy & Clinical Pharmacology': ['Pharmacist'],
  'Nursing Administration': ['Nursing', 'Nurse', 'Nurses', 'Staff Nurse'],
  'Outpatient Department (OPD) & Front Office': [
    'Front Office',
    'Front Desk',
    'Reception',
    'Receptionist',
  ],
  'Billing, Accounts & Finance': [
    'Billing',
    'Billing & TPA',
    'Billing & Insurance',
    'Finance',
    'Billing & Accounts',
    'Accounts',
  ],
  'Central Sterile Supply Department (CSSD)': [
    'CSSD',
    'Central Sterile Supply',
  ],
  'Medical Records Department (MRD) & Coding': ['MRD', 'Medical Records'],
  'Human Resources, Security & Support Services': [
    'HR',
    'Human Resources',
    'HR & Admin',
    'Admin',
    'Administration',
    'Administrator',
  ],
  'Dialysis Unit (Haemodialysis & Peritoneal)': ['Dialysis', 'Haemodialysis'],
  'Stroke & Neuro-Rehabilitation': ['Stroke', 'Stroke Unit'],
  'Medical Endoscopy': ['Endoscopy'],
  'Allergy & Asthma Care': ['Allergy', 'Asthma'],
  'Geriatrics & Elderly Care': ['Geriatrics', 'Geriatrician', 'Elderly Care'],
  'Vascular & Endovascular Surgery': ['Vascular Surgery', 'Vascular Surgeon'],
  'Joint Replacement & Arthroplasty': [
    'Joint Replacement',
    'Knee Replacement',
    'Hip Replacement',
  ],
  'Paediatric Intensive Care Unit (PICU)': ['PICU'],
  'Surgical Intensive Care Unit (SICU)': ['SICU', 'Surgical ICU'],
  'Coronary Care Unit (CCU / Cardiac ICU)': [
    'CCU',
    'Coronary Care',
    'Cardiac ICU',
  ],
  'High Dependency Unit (HDU / Step-Down)': ['HDU', 'High Dependency Unit'],
  'Operating Theatres (Main OT Complex)': [
    'OT',
    'Operation Theatre',
    'Operating Theatre',
    'Main OT',
  ],
  'Radiation Oncology & Radiotherapy': ['Radiotherapy', 'Radiation Oncology'],
  'Integrative & Holistic Medicine (AYUSH)': [
    'AYUSH',
    'Integrative Medicine',
    'Yoga',
    'Naturopathy',
  ],
  'Insurance, TPA & Corporate Desk': ['Insurance', 'TPA', 'Insurance Desk'],
  'Infection Prevention & Control (IPC)': ['IPC', 'Infection Control'],
  'Quality Assurance & Accreditation (NABH / JCI / CQC)': [
    'Quality',
    'Quality Assurance',
  ],
  'Biomedical Engineering & Facility Maintenance': [
    'Biomedical',
    'Biomedical Engineering',
    'Maintenance',
  ],
};

/** Names from the shorter list this one replaced, still on some organisations' records. */
const FORMER_NAMES: Record<string, string> = {
  'Cardiothoracic & Vascular Surgery':
    'Cardiothoracic & Vascular Surgery (CTVS)',
  'General Medicine': 'General Medicine (Internal Medicine)',
  Orthopaedics: 'Orthopaedics & Trauma Surgery',
  'Obstetrics & Gynaecology': 'Obstetrics & Gynaecology (OBG)',
  'IVF & Reproductive Medicine': 'IVF, Fertility & Assisted Reproduction',
  Neonatology: 'Neonatology & NICU',
  'Nephrology & Dialysis': 'Nephrology',
  Urology: 'Urology & Andrology',
  Gastroenterology: 'Gastroenterology & Hepatology',
  Pulmonology: 'Pulmonology & Respiratory Medicine',
  Oncology: 'Medical Oncology',
  Dermatology: 'Dermatology, Venereology & Cosmetology',
  Ophthalmology: 'Ophthalmology & Vitreoretinal Surgery',
  ENT: 'ENT (Otorhinolaryngology & Head-Neck Surgery)',
  Psychiatry: 'Psychiatry & Behavioural Health',
  Rheumatology: 'Rheumatology & Clinical Immunology',
  Haematology: 'Haematology & Bone Marrow Transplant',
  'Plastic & Reconstructive Surgery':
    'Plastic, Reconstructive & Cosmetic Surgery',
  'Dental & Maxillofacial Surgery': 'Dental, Oral & Maxillofacial Surgery',
  'Physiotherapy & Rehabilitation': 'Physiotherapy & Physical Rehabilitation',
  'Ayurveda & Integrative Medicine': 'Ayurveda & Panchakarma',
  'Emergency & Trauma Medicine': 'Emergency & Trauma Medicine (Casualty / A&E)',
  'ICU / Critical Care': 'Intensive Care Unit (Medical ICU / MICU)',
  Anaesthesiology: 'Anaesthesiology & Pain Medicine',
  'Radiology & Imaging':
    'Radiology & Diagnostic Imaging (X-Ray, Ultrasound, CT, MRI)',
  'Pathology & Lab Medicine': 'Clinical Pathology & Biochemistry',
  'Blood Bank & Transfusion Medicine': 'Transfusion Medicine & Blood Bank',
  Pharmacy: 'Pharmacy & Clinical Pharmacology',
  'Front Office & Reception': 'Outpatient Department (OPD) & Front Office',
  'Billing & Insurance (TPA)': 'Billing, Accounts & Finance',
  'Central Sterile Supply (CSSD)': 'Central Sterile Supply Department (CSSD)',
  'Medical Records (MRD)': 'Medical Records Department (MRD) & Coding',
  'HR & Administration': 'Human Resources, Security & Support Services',
};

/** Every other name a department is known by, its earlier standard one included. */
const alsoCalled = (department: string): string[] => [
  ...(ALSO[department] ?? []),
  ...Object.keys(FORMER_NAMES).filter((n) => FORMER_NAMES[n] === department),
];

/** What two spellings of one name share: "Orthopedics", "ORTHOPAEDICS" and "orthopaedics ". */
export const nameKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/ae|oe/g, 'e')
    .trim();

const DEPARTMENT_BY_KEY = new Map(
  STANDARD_DEPARTMENTS.map((d) => [nameKey(d), d]),
);
const FORMER_BY_KEY = new Map(
  Object.entries(FORMER_NAMES).map(([was, now]) => [nameKey(was), now]),
);
const DEPARTMENT_BY_WORD = new Map([
  ...Object.entries(ALSO).flatMap(([d, words]) =>
    words.map((w) => [nameKey(w), d] as const),
  ),
  ...SPECIALIZATIONS.map((s) => [nameKey(s.name), s.department] as const),
  ...FORMER_BY_KEY,
  ...DEPARTMENT_BY_KEY,
]);
const SPECIALIZATION_BY_KEY = new Map(
  SPECIALIZATION_NAMES.map((s) => [nameKey(s), s]),
);

/** The standard department a text most likely means: "cardiologist" is Cardiology, "hr" is HR & Administration. */
export const likelyDepartment = (text: string): string | null =>
  DEPARTMENT_BY_WORD.get(nameKey(text)) ?? null;

/** The standard department an earlier standard name became. */
export const renamedDepartment = (text: string): string | null =>
  FORMER_BY_KEY.get(nameKey(text)) ?? null;

const ACRONYMS = new Set(
  (
    'AMU CCU CSSD CT CTVS ECG EEG EMG ENT EPAU ER HDU HIV HR ICU IPC IPD IT ' +
    'IVF MICU MRD MRI NCV NICU OBG OBGYN OPD OT PACU PET PFT PICU SDEC SICU ' +
    'TB TMT TPA USG AYUSH'
  ).split(' '),
);
const SMALL_WORDS = new Set(['and', 'at', 'for', 'in', 'of', 'the', 'to']);

/** A typed name in title case: "pain & palliative care" is "Pain & Palliative Care", "icu step down" is "ICU Step Down". */
export function tidyName(text: string): string {
  const name = text.trim().replace(/\s+/g, ' ');
  // Capitals typed on purpose are kept, unless it's all in capitals.
  const shouted = name === name.toUpperCase() && name.length > 4;
  return name.replace(/[\p{L}\p{M}\p{N}'’]+/gu, (word, at: number) => {
    const upper = word.toUpperCase();
    if (ACRONYMS.has(upper)) return upper;
    const lower = word.toLowerCase();
    if (at > 0 && SMALL_WORDS.has(lower)) return lower;
    if (!shouted && word.slice(1) !== lower.slice(1)) return word;
    return upper[0] + lower.slice(1);
  });
}

/**
 * How a department's name is stored: as the organisation or the standard list
 * already has it, whatever the case or spelling, or else in title case.
 */
export function departmentName(text: string, own: string[] = []): string {
  const key = nameKey(text);
  return (
    DEPARTMENT_BY_KEY.get(key) ??
    own.find((d) => nameKey(d) === key) ??
    tidyName(text)
  );
}

/** A doctor's specialization: the standard spelling if it has one, else title case. */
export const specializationName = (text: string): string =>
  SPECIALIZATION_BY_KEY.get(nameKey(text)) ?? tidyName(text);

/** A list of departments, each named as it's stored and without repeats. */
export const departmentNames = (texts: string[]) => [
  ...new Set(texts.filter((t) => t.trim()).map((t) => departmentName(t))),
];

/** A clinic's or hospital's specialties, spelled as on the standard lists and without repeats. */
export function specialtyNames(texts: string[]): string[] {
  const names = texts
    .filter((t) => t.trim())
    .map((t) => SPECIALIZATION_BY_KEY.get(nameKey(t)) ?? departmentName(t));
  return [...new Map(names.map((n) => [nameKey(n), n])).values()];
}

/** Words that say "a doctor" and nothing about which one: "heart specialist", "skin doctor". */
const FILLER = /\b(doctors?|dr|specialists?|department|clinic|hospital)\b/g;
/** Too general to look for inside a longer name: "Medicine" is in "Emergency Medicine". */
const ONLY_ALONE = new Set(
  'General Medicine Physician Doctor Surgery Surgeon Lab'.split(' '),
);
const MIN_PREFIX_LENGTH = 3;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Text at the start of a word: "Urolog" is in "Urologist", not in "Neurologist". */
export const wordStart = (text: string) =>
  new RegExp(`(^|[^a-z])${escaped(text.trim())}`, 'i');

/** A whole name inside a stored one, with "ae" or "e" and "&" or "and": "ENT" isn't in "Dentist". */
const wholeName = (name: string) => {
  const loose = escaped(name).replace(/ae/gi, 'a?e').replace(/&/g, '(&|and)');
  return new RegExp(
    ONLY_ALONE.has(name) ? `^${loose}$` : `(^|[^a-z])${loose}($|[^a-z])`,
    'i',
  );
};

/**
 * What else to look for when a patient searches: the doctors, departments and
 * plain words that mean the same ("Cardiologist", "heart" and a hospital's
 * Cardiology department). Null when the text names no specialty.
 */
export function searchTerms(text: string) {
  const words = nameKey(text);
  const typed = words.replace(FILLER, ' ').replace(/\s+/g, ' ').trim() || words;
  const means = (name: string) =>
    typed.length < MIN_PREFIX_LENGTH
      ? nameKey(name) === typed
      : nameKey(name).startsWith(typed);
  const doctors = new Set<string>();
  const departments = new Set<string>();
  for (const s of SPECIALIZATIONS)
    if (means(s.name)) {
      doctors.add(s.name);
      departments.add(s.department);
    }
  for (const d of PATIENT_DEPARTMENTS)
    if ([d, ...alsoCalled(d)].some(means)) {
      departments.add(d);
      for (const s of SPECIALIZATIONS)
        if (s.department === d) doctors.add(s.name);
    }
  if (!departments.size) return null;
  return {
    /** As a clinic's specialty or a hospital's department. */
    names: [
      ...doctors,
      ...[...departments].flatMap((d) => [d, ...alsoCalled(d)]),
    ].map(wholeName),
    /** As the specialization of a doctor on the staff. */
    doctors: [...doctors],
  };
}
