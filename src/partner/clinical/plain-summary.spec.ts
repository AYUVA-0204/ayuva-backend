import { plainSummary } from './plain-summary';

describe('plainSummary', () => {
  it('turns prescription shorthand into three plain points', () => {
    const [found, meds, next] = plainSummary({
      diagnoses: ['Acute viral fever'],
      items: [
        {
          medicine: 'Paracetamol',
          strength: '650 mg',
          frequency: '1-0-1',
          duration: '5 days',
          instructions: 'PC',
        },
        {
          medicine: 'Pantoprazole',
          strength: '40 mg',
          frequency: 'OD',
          duration: 'Continue',
          instructions: 'AC',
        },
        { medicine: '  ', frequency: 'BD' },
      ],
      investigations: ['CBC', 'Dengue NS1'],
      followUpDate: '2026-12-21',
    });
    expect(found).toBe('What the doctor found: Acute viral fever.');
    expect(meds).toBe(
      'Take Paracetamol 650 mg morning and night after food for 5 days; Pantoprazole 40 mg once a day before food until your doctor tells you to stop.',
    );
    expect(next).toBe(
      'Get these tests done: CBC and Dengue NS1. See your doctor again on 21 Dec 2026.',
    );
  });

  it('still makes three points from an almost empty prescription', () => {
    expect(
      plainSummary({ diagnoses: [], items: [], investigations: [] }),
    ).toEqual([
      'Your doctor has written up your visit. The prescription is in your Medical Vault.',
      'No medicines this time.',
      'No tests or review visit this time. Contact your doctor if you feel worse or do not get better.',
    ]);
  });

  it('keeps long lists short', () => {
    const [found, meds] = plainSummary({
      diagnoses: ['A', 'B', 'C', 'D'],
      items: ['M1', 'M2', 'M3', 'M4', 'M5'].map((medicine) => ({
        medicine,
        frequency: 'SOS',
      })),
      investigations: [],
    });
    expect(found).toBe('What the doctor found: A and B, and 2 more.');
    expect(meds).toBe(
      'Take M1 only when needed; M2 only when needed; and 3 more medicines. All 5 are on the prescription in your Medical Vault.',
    );
  });
});
