import { tubesFor } from './lis-tests';

describe('tubesFor', () => {
  it('groups tests by tube', () => {
    expect(
      tubesFor(['CBC, ESR', 'LFT and serum creatinine', 'PT-INR']).map(
        (t) => `${t.container}: ${t.tests.join(', ')}`,
      ),
    ).toEqual([
      'EDTA (lavender): CBC, ESR',
      'Plain / SST (red / gold): LFT, RFT',
      'Citrate (light blue): PT/INR',
    ]);
  });

  it('leaves scans and unknown tests alone', () => {
    expect(tubesFor(['X-ray chest PA', 'ECG', 'MRI brain'])).toEqual([]);
  });

  it('lists a repeated test once', () => {
    expect(tubesFor(['CBC', 'complete blood count'])[0].tests).toEqual(['CBC']);
  });
});
