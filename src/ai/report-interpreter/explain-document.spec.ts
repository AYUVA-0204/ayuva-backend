import { simplifyDocument } from '../../core/records/plain-language';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';
import { explainDocument } from './explain-document';

const LAB = MedicalRecordType.LAB_REPORT;
const explain = (type: MedicalRecordType, text: string) =>
  explainDocument(type, simplifyDocument(text));

describe('explainDocument', () => {
  const report = [
    'METROPOLIS HEALTHCARE LTD',
    'Haemoglobin 11.2 L g/dL 12.0 - 15.0',
    'TSH 3.1 uIU/mL 0.4 - 4.5',
    'LDL Cholesterol : 162 mg/dL 0 - 130',
  ].join('\n');

  it('lists only what the report says, each against its own printed range', () => {
    const out = explain(LAB, report);
    expect(out.aiStatus).toBe('interpreted');
    expect(out.highlightedValues).toEqual([
      {
        label: 'Haemoglobin',
        value: '11.2 g/dL',
        referenceRange: '12 – 15 g/dL',
        status: 'low',
      },
      {
        label: 'TSH',
        value: '3.1 uIU/mL',
        referenceRange: '0.4 – 4.5 uIU/mL',
        status: 'normal',
      },
      {
        label: 'LDL Cholesterol',
        value: '162 mg/dL',
        referenceRange: '0 – 130 mg/dL',
        status: 'high',
      },
    ]);
    expect(out.summaryText).toBe(
      'AYUVA read 3 results on this report that have a range printed beside them. 1 is within its range. Haemoglobin is below its range and LDL Cholesterol is above its range. Any other results on the report aren’t listed here, so keep the full report beside this. Your doctor can tell you what they mean for you.',
    );
    expect(out.suggestedQuestions[0]).toBe(
      'My Haemoglobin is below the range on this report. What does that mean for me?',
    );
    expect(out.glossaryTerms.map((t) => t.term)).toContain('Haemoglobin');
  });

  it('says so when every result is within its range', () => {
    const one = explain(
      LAB,
      'Thyroid profile report\nTSH 3.1 uIU/mL 0.4 - 4.5',
    );
    expect(one.summaryText).toContain('It’s within its range.');
    const two = explain(
      LAB,
      'TSH 3.1 uIU/mL 0.4 - 4.5\nHaemoglobin 13.2 g/dL 12.0 - 15.0',
    );
    expect(two.summaryText).toContain('All 2 are within their ranges.');
  });

  it('names three results outside their range and counts the rest', () => {
    const out = explain(
      LAB,
      ['A1', 'B1', 'C1', 'D1', 'E1']
        .map((n) => `Test ${n} 20 mg/dL 5 - 10`)
        .join('\n'),
    );
    expect(out.summaryText).toContain(
      'Test A1 is above its range, Test B1 is above its range, Test C1 is above its range and 2 more are outside theirs.',
    );
  });

  it('never lists a value it did not find: other words only', () => {
    const out = explain(
      LAB,
      'Haemoglobin and platelets were normal on review.',
    );
    expect(out.highlightedValues).toEqual([]);
    expect(out.aiStatus).toBe('interpreted');
    expect(out.summaryText).toMatch(/couldn’t find any results/);
    expect(out.glossaryTerms.length).toBeGreaterThan(0);
  });

  it('does not take numbers on other documents for results', () => {
    const out = explain(
      MedicalRecordType.DISCHARGE,
      'Haemoglobin 11.2 g/dL 12.0 - 15.0 on admission.',
    );
    expect(out.highlightedValues).toEqual([]);
    expect(out.summaryText).not.toMatch(/results/);
  });

  it.each(Object.values(MedicalRecordType))(
    'is honest about a photo or a scanned copy (%s)',
    (type) => {
      const out = explain(type, '');
      expect(out).toMatchObject({
        aiStatus: 'unavailable',
        highlightedValues: [],
        glossaryTerms: [],
        suggestedQuestions: [],
      });
      expect(out.summaryText).toMatch(/couldn’t find any text to read/);
    },
  );
});
