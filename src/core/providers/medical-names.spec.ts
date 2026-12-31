import {
  SPECIALIZATIONS,
  STANDARD_DEPARTMENTS,
  departmentName,
  departmentNames,
  likelyDepartment,
  searchTerms,
  specialtyNames,
  specializationName,
  tidyName,
  wordStart,
} from './medical-names';

describe('standard departments and specializations', () => {
  it('has every name once, no longer than a department field takes, and a standard department for each specialization', () => {
    expect(STANDARD_DEPARTMENTS).toHaveLength(105);
    expect(new Set(STANDARD_DEPARTMENTS).size).toBe(105);
    for (const d of STANDARD_DEPARTMENTS)
      expect(d.length).toBeLessThanOrEqual(80);
    expect(new Set(SPECIALIZATIONS.map((s) => s.name)).size).toBe(33);
    for (const s of SPECIALIZATIONS)
      expect(STANDARD_DEPARTMENTS).toContain(s.department);
  });

  it('keeps standard names as they are when stored again', () => {
    for (const d of STANDARD_DEPARTMENTS) {
      expect(departmentName(d)).toBe(d);
      expect(likelyDepartment(d)).toBe(d);
    }
    const names = SPECIALIZATIONS.map((s) => s.name);
    expect(specialtyNames(names)).toEqual(names);
  });
});

describe('storing a department', () => {
  it.each([
    ['cardiology', 'Cardiology'],
    ['  CARDIOLOGY ', 'Cardiology'],
    ['Pediatrics', 'Paediatrics'],
    ['neonatology and nicu', 'Neonatology & NICU'],
    [
      'coronary care unit ccu/cardiac icu',
      'Coronary Care Unit (CCU / Cardiac ICU)',
    ],
    ['pain & palliative care', 'Pain & Palliative Care'],
    ['icu step down', 'ICU Step Down'],
    ['school of nursing', 'School of Nursing'],
    ['WOUND CLINIC', 'Wound Clinic'],
    ["women's health", "Women's Health"],
    ['McArdle unit', 'McArdle Unit'],
    ['हृदय रोग', 'हृदय रोग'],
  ])('%p is stored as %p', (typed, stored) => {
    expect(departmentName(typed)).toBe(stored);
    expect(departmentName(stored)).toBe(stored);
  });

  it("uses the organisation's own spelling of a custom name", () => {
    expect(departmentName('mcardle UNIT', ['McArdle Unit'])).toBe(
      'McArdle Unit',
    );
  });

  it('drops blanks and repeats from a list', () => {
    expect(departmentNames(['ent', 'ENT ', '', 'Pain clinic'])).toEqual([
      'ENT',
      'Pain Clinic',
    ]);
    expect(specialtyNames(['cardiologist', 'Cardiologist', ' '])).toEqual([
      'Cardiologist',
    ]);
  });

  it.each([
    ['cardiologist', 'Cardiology'],
    ['hr', 'Human Resources, Security & Support Services'],
    ['nurse', 'Nursing Administration'],
    ['Emergency', 'Emergency & Trauma Medicine (Casualty / A&E)'],
    ['Nephrology & Dialysis', 'Nephrology'],
    ['ICU / Critical Care', 'Intensive Care Unit (Medical ICU / MICU)'],
    ['dialysis', 'Dialysis Unit (Haemodialysis & Peritoneal)'],
    ['Cath Lab', null],
  ])('%p most likely means %p', (typed, department) => {
    expect(likelyDepartment(typed)).toBe(department);
  });

  it('stores a specialization in its standard spelling, or in title case', () => {
    expect(specializationName('cardiologist')).toBe('Cardiologist');
    expect(specializationName('paediatric urologist')).toBe(
      'Paediatric Urologist',
    );
    expect(specializationName('')).toBe('');
  });

  it('leaves an empty text empty', () => {
    expect(tidyName('  ')).toBe('');
  });
});

describe('searchTerms', () => {
  const finds = (search: string, stored: string) =>
    !!searchTerms(search)?.names.some((n) => n.test(stored));

  it.each([
    ['Cardiologist', 'Cardiology'],
    ['Cardiologist', 'Interventional Cardiologist'],
    ['heart specialist', 'Cardiology'],
    ['ENT Surgeon', 'ENT'],
    ['Orthopaedic Surgeon', 'Orthopedics'],
    ['Obstetrician & Gynaecologist', 'Obstetrics and Gynecology'],
    ['General Physician', 'Internal Medicine'],
    ['GP', 'General Physician'],
    ['skin doctor', 'Dermatology'],
  ])('%p finds %p', (search, stored) => {
    expect(finds(search, stored)).toBe(true);
  });

  it.each([
    ['ENT Surgeon', 'Dentist'],
    ['Urologist', 'Neurologist'],
    ['Urologist', 'Neurology'],
    ['General Physician', 'General Surgery'],
    ['General Physician', 'Emergency Medicine'],
    ['General Physician', 'Ayurvedic Physician'],
    ['Pathologist', 'Physiotherapy & Rehabilitation'],
  ])('%p does not find %p', (search, stored) => {
    expect(finds(search, stored)).toBe(false);
  });

  it("names the doctors to look for on a hospital's staff", () => {
    expect(searchTerms('heart')?.doctors).toEqual(
      expect.arrayContaining(['Cardiologist', 'Interventional Cardiologist']),
    );
    expect(searchTerms('Interventional Cardiologist')?.doctors).toEqual([
      'Interventional Cardiologist',
    ]);
  });

  it.each(['Apollo', 'Dr Sharma', 'billing', 'zz', ''])(
    '%p names no specialty',
    (text) => expect(searchTerms(text)).toBeNull(),
  );

  it('matches from the start of a word', () => {
    expect(wordStart('urolog').test('Paediatric Urology')).toBe(true);
    expect(wordStart('urolog').test('Neurology')).toBe(false);
    expect(wordStart('c++ (').test('c++ (x')).toBe(true);
  });
});
