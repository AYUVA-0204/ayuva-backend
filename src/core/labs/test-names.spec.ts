import { sameTest, testKeys } from './test-names';

describe('test names', () => {
  const cbc = testKeys(['Complete Blood Count', 'CBC']);

  it('matches a centre’s own way of writing the test', () => {
    expect(sameTest(cbc, testKeys(['Complete Blood Count (CBC)']))).toBe(true);
    expect(sameTest(cbc, testKeys(['Full haemogram', 'CBC']))).toBe(true);
    expect(sameTest(cbc, testKeys(['complete blood-count']))).toBe(true);
  });

  it('keeps different tests apart', () => {
    const pair = (x: string, y: string) =>
      sameTest(testKeys([x]), testKeys([y]));
    expect(pair('CT scan (Chest)', 'X-ray (Chest)')).toBe(false);
    expect(pair('Blood sugar (PP)', 'Blood sugar (Fasting)')).toBe(false);
    expect(sameTest(cbc, testKeys(['Blood Sugar (Fasting)', 'FBS']))).toBe(
      false,
    );
    expect(sameTest(testKeys(['CT chest']), testKeys(['X-ray chest']))).toBe(
      false,
    );
  });
});
