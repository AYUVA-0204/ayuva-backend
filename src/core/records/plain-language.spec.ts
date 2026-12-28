import { simplifyDocument } from './plain-language';

describe('simplifyDocument', () => {
  const lab = [
    'METROPOLIS HEALTHCARE LTD',
    'Patient Name : Neha Rao   Age : 36 Years',
    'Report Date: 02/11/2026',
    'Test Result Unit Biological Ref. Interval',
    'Haemoglobin 11.2 L g/dL 12.0 - 15.0',
    'TSH 3.1 uIU/mL 0.4 - 4.5',
    'LDL Cholesterol : 162 mg/dL 0 - 130',
    'Phone: 022 6650 5555 Age 20 - 60',
  ].join('\n');

  it('places each value against the range printed beside it', () => {
    const { values } = simplifyDocument(lab);
    expect(values).toEqual([
      {
        name: 'Haemoglobin',
        value: 11.2,
        unit: 'g/dL',
        low: 12,
        high: 15,
        position: 'below',
      },
      {
        name: 'TSH',
        value: 3.1,
        unit: 'uIU/mL',
        low: 0.4,
        high: 4.5,
        position: 'within',
      },
      {
        name: 'LDL Cholesterol',
        value: 162,
        unit: 'mg/dL',
        low: 0,
        high: 130,
        position: 'above',
      },
    ]);
  });

  it('explains the medical words the document uses, once each', () => {
    const terms = simplifyDocument(lab).terms.map((t) => t.term);
    expect(terms).toEqual(
      expect.arrayContaining([
        'Haemoglobin',
        'TSH',
        'LDL cholesterol',
        'Cholesterol',
      ]),
    );
    expect(new Set(terms).size).toBe(terms.length);
  });

  it('reads radiology wording', () => {
    const { terms, values } = simplifyDocument(
      'CHEST X-RAY PA VIEW\nFindings: Mild cardiomegaly. No pleural effusion.\nIMPRESSION: Bilateral lung fields unremarkable.',
    );
    expect(terms.map((t) => t.term)).toEqual(
      expect.arrayContaining([
        'Impression',
        'Unremarkable',
        'Effusion',
        'Cardiomegaly',
        'Bilateral',
      ]),
    );
    expect(values).toEqual([]);
  });

  it('says so when there is no text to read', () => {
    expect(simplifyDocument('   ')).toEqual({
      textRead: false,
      terms: [],
      values: [],
    });
  });
});

describe('simplifyDocument: shorthand and typical ranges', () => {
  it('explains report shorthand and gives a typical range only when none is printed', () => {
    const g = simplifyDocument(
      'Impression: WNL. S/O mild fatty liver on USG.\nTSH 3.1 uIU/mL\nHaemoglobin 12.4 g/dL 12.0 - 15.0',
    );
    const by = (t: string) => g.terms.find((x) => x.term === t);
    expect(by('WNL')?.plain).toMatch(/within normal limits/);
    expect(by('S/O')).toBeDefined();
    expect(by('USG')).toBeDefined();
    expect(by('TSH')?.typicalRange).toMatch(/^Typical adult range/);
    expect(by('Haemoglobin')?.typicalRange).toBeUndefined();
  });
});

describe('simplifyDocument: which number on the line is the result', () => {
  const read = (line: string) =>
    simplifyDocument(`Laboratory report for a patient\n${line}`).values.map(
      (v) => `${v.name} = ${v.value} ${v.unit} (${v.position})`,
    );

  it.each([
    ['CA 125 18 U/mL 0 - 35', 'CA 125 = 18 U/mL (within)'],
    ['VITAMIN B 12 350 pg/mL 200 - 900', 'VITAMIN B 12 = 350 pg/mL (within)'],
    [
      '25 Hydroxy Vitamin D 18 ng/mL 30 - 100',
      '25 Hydroxy Vitamin D = 18 ng/mL (below)',
    ],
    [
      'Plasma Glucose 2 Hrs PP 156 mg/dL 70 - 140',
      'Plasma Glucose 2 Hrs PP = 156 mg/dL (above)',
    ],
    [
      'Cortisol 8 AM 12.3 ug/dL 6.2 - 19.4',
      'Cortisol 8 AM = 12.3 ug/dL (within)',
    ],
    // The last visit's result, printed beside this one.
    [
      'Haemoglobin 11.2 g/dL 10.9 12.0 - 15.0',
      'Haemoglobin = 11.2 g/dL (below)',
    ],
    ['WBC count 11.9 10^3/uL 4 – 11 High', 'WBC count = 11.9 10^3/uL (above)'],
    ['Platelets 250 10 3/uL 150 - 400', 'Platelets = 250 10^3/uL (within)'],
    [
      'Platelet Count 2,50,000 /cumm 1,50,000 - 4,50,000',
      'Platelet Count = 250000 /cumm (within)',
    ],
    ['Sodium 140 (135-145)', 'Sodium = 140  (within)'],
  ])('%s', (line, reading) => {
    expect(read(line)).toEqual([reading]);
  });

  it.each([
    ['bands', 'Vitamin D 18 ng/mL 0 - 20 : Deficient'],
    ['several bands', 'Vitamin D 18 ng/mL Low 0 - 20 Enough 30 - 100'],
    ['men and women', 'Haemoglobin 12.4 g/dL 13.0 - 17.0 (M) 12.0 - 15.0 (F)'],
    ['two results', 'Sodium 140 138 135 - 145'],
    ['a dose', 'Paracetamol 500 mg 1 - 2 tablets'],
    ['a dose pattern', 'Metformin 500 mg 1-0-1 after food'],
    ['a date', 'Collected On 12 Nov 2026 10 - 12 AM'],
  ])('lists nothing when the line is unclear: %s', (_why, line) => {
    expect(read(line)).toEqual([]);
  });
});
