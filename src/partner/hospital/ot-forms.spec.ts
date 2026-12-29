import {
  antibioticAllergy,
  markedSide,
  operationName,
  siteMarkProblem,
} from './ot-forms';
import { risksFor } from './surgical-risks';

describe('marking the operative site', () => {
  it('reads the patient’s side, which swaps between the front and back views', () => {
    expect(markedSide('body-front', [150, 300])).toBe('right');
    expect(markedSide('body-front', [250, 300])).toBe('left');
    expect(markedSide('head', [150, 205])).toBe('right');
    expect(markedSide('body-back', [150, 300])).toBe('left');
    expect(markedSide('body-back', [250, 300])).toBe('right');
  });

  it('needs marks on both sides for bilateral, and ignores the midline', () => {
    expect(markedSide('body-front', [150, 300, 250, 300])).toBe('bilateral');
    expect(markedSide('body-front', [200, 60])).toBeNull();
    expect(markedSide('body-front', [203, 60, 250, 300])).toBe('left');
  });

  it.each([
    ['left', [250, 300], null],
    ['left', [150, 300], /booked for the left, but the marks are on the right/],
    [
      'left',
      [250, 300, 150, 300],
      /booked for the left, but the marks are on both sides/,
    ],
    [
      'bilateral',
      [250, 300],
      /booked for both sides, but the marks are on the left/,
    ],
    ['right', [200, 60], /the marks are on the midline/],
    ['na', [200, 60], null],
    ['na', [], /Mark the site/],
    ['left', [250], /Mark the site/],
  ])('booked %s, marked at %j', (side, marks, problem) => {
    const found = siteMarkProblem(side, 'body-front', marks);
    if (problem) expect(found).toMatch(problem);
    else expect(found).toBeNull();
  });
});

describe('antibiotic against the allergies', () => {
  it.each([
    // The same medicine, whatever it is written as.
    ['Cefazolin', 'Cefazolin', /recorded as allergic to Cefazolin$/],
    ['Inj. Vancomycin 1 g', 'vancomycin (red man)', /allergic to vancomycin/],
    ['Augmentin', 'Amoxicillin', /allergic to Amoxicillin/],
    // The same family.
    ['Co-amoxiclav', 'Penicillin', /same family \(penicillins\)/],
    ['Ampicillin-sulbactam', 'Penicillins', /same family \(penicillins\)/],
    ['Piperacillin-tazobactam', 'penicillin', /same family \(penicillins\)/],
    ['Pip-Taz 4.5 g', 'penicillin', /same family \(penicillins\)/],
    ['Supacef', 'cephalosporin', /same family \(cephalosporins\)/],
    ['Cefuroxime', 'Cephalosporins', /same family \(cephalosporins\)/],
    ['Gentamicin', 'Amikacin', /same family \(aminoglycosides\)/],
    ['Cefazolin', 'Beta-lactam antibiotics', /same family/],
    // A related family.
    ['Cefazolin', 'Penicillin', /related antibiotic \(beta-lactam\)/],
  ])('warns about %s when allergic to %s', (drug, allergy, message) => {
    expect(antibioticAllergy(drug, ['Latex', allergy])).toMatch(message);
  });

  it.each([
    ['Clindamycin', 'Penicillin'],
    ['Vancomycin', 'Cefuroxime'],
    ['Metronidazole', 'Sulfa drugs'],
    ['Cefazolin', 'Peanuts'],
  ])('says nothing about %s when allergic to %s', (drug, allergy) => {
    expect(antibioticAllergy(drug, [allergy])).toBeNull();
  });

  it('puts the certain clash above the possible one', () => {
    expect(antibioticAllergy('Cefazolin', ['Penicillin', 'Cefazolin'])).toMatch(
      /allergic to Cefazolin$/,
    );
  });
});

describe('risks on the consent sheet', () => {
  it('starts with what is particular to the operation', () => {
    const knee = risksFor('Total Knee Replacement', 'spinal');
    expect(knee[0]).toMatch(/new joint/);
    expect(knee.join()).not.toMatch(/hip coming out/);
    expect(knee).toContainEqual(expect.stringMatching(/^Bleeding/));
    expect(knee.at(-1)).toMatch(/^Spinal anaesthesia/);
    expect(risksFor('THR', 'spinal').join()).toMatch(/hip coming out of place/);
    expect(risksFor('Laparoscopic cholecystectomy', 'general').join()).toMatch(
      /bile leak.*keyhole to open/i,
    );
  });

  it('leaves the open-surgery risks off a small procedure', () => {
    const eye = risksFor('Cataract surgery with IOL', 'local');
    expect(eye.join()).not.toMatch(/Blood clots|transfusion/);
    expect(eye[0]).toMatch(/Infection inside the eye/);
  });

  it('still lists the usual risks for an operation it doesn’t know', () => {
    const list = risksFor('Zylorectomy', 'general');
    expect(list.length).toBeGreaterThan(4);
    expect(new Set(list).size).toBe(list.length);
  });
});

it('names the operation with its side', () => {
  expect(operationName({ procedure: 'Appendectomy', side: 'na' })).toBe(
    'Appendectomy',
  );
  expect(operationName({ procedure: 'TKR', side: 'bilateral' })).toBe(
    'TKR (both sides)',
  );
});
