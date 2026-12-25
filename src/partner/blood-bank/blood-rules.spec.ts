import {
  BLOOD_GROUPS,
  BloodGroup,
  bagCode,
  bagExpiry,
  compatibility,
  defaultExpiry,
  parseGroup,
  rangeText,
  screeningVerdict,
  suggestBags,
  trackExcursion,
} from './blood-rules';

/** Bag groups a patient can receive without a caution or a stop. */
const accepts = (
  component: Parameters<typeof compatibility>[0],
  patient: BloodGroup,
) =>
  BLOOD_GROUPS.filter((bag) =>
    ['match', 'compatible'].includes(
      compatibility(component, patient, bag).level,
    ),
  ).sort();

describe('blood compatibility', () => {
  it('follows the red cell table, including Rh', () => {
    expect(accepts('prbc', 'O-')).toEqual(['O-']);
    expect(accepts('prbc', 'O+')).toEqual(['O+', 'O-']);
    expect(accepts('prbc', 'A-')).toEqual(['A-', 'O-']);
    expect(accepts('prbc', 'A+')).toEqual(['A+', 'A-', 'O+', 'O-']);
    expect(accepts('prbc', 'B-')).toEqual(['B-', 'O-']);
    expect(accepts('prbc', 'B+')).toEqual(['B+', 'B-', 'O+', 'O-']);
    expect(accepts('prbc', 'AB-')).toEqual(['A-', 'AB-', 'B-', 'O-']);
    expect(accepts('prbc', 'AB+')).toEqual([...BLOOD_GROUPS].sort());
  });

  it('gives plasma the other way round and ignores Rh', () => {
    expect(accepts('ffp', 'AB-')).toEqual(['AB+', 'AB-']);
    expect(accepts('ffp', 'A+')).toEqual(['A+', 'A-', 'AB+', 'AB-']);
    expect(accepts('ffp', 'B-')).toEqual(['AB+', 'AB-', 'B+', 'B-']);
    expect(accepts('ffp', 'O-')).toEqual([...BLOOD_GROUPS].sort());
    expect(compatibility('ffp', 'AB+', 'O+').level).toBe('incompatible');
  });

  it("keeps whole blood to the patient's own ABO group", () => {
    expect(accepts('whole_blood', 'B+')).toEqual(['B+', 'B-']);
    expect(accepts('whole_blood', 'AB+')).toEqual(['AB+', 'AB-']);
    expect(accepts('whole_blood', 'A-')).toEqual(['A-']);
  });

  it('stops Rh-positive red cells for an Rh-negative patient', () => {
    const r = compatibility('prbc', 'B-', 'B+');
    expect(r.level).toBe('incompatible');
    expect(r.reason).toContain('Rh-negative');
  });

  it('never hard-stops platelets, but asks for a reason out of group', () => {
    for (const p of BLOOD_GROUPS)
      for (const b of BLOOD_GROUPS)
        expect(compatibility('platelets', p, b).level).not.toBe('incompatible');
    expect(compatibility('platelets', 'A+', 'O+').level).toBe('caution');
    expect(compatibility('platelets', 'A-', 'A+').level).toBe('caution');
    expect(compatibility('platelets', 'A+', 'AB+').level).toBe('compatible');
  });
});

it('reads groups the way people write them', () => {
  expect(parseGroup('O positive')).toBe('O+');
  expect(parseGroup('b +ve')).toBe('B+');
  expect(parseGroup('AB Neg')).toBe('AB-');
  expect(parseGroup('0-')).toBe('O-');
  expect(parseGroup('A')).toBeNull();
  expect(parseGroup('')).toBeNull();
  expect(parseGroup(undefined)).toBeNull();
});

describe('infection screening', () => {
  const clear = {
    hiv: 'non_reactive',
    hbsag: 'non_reactive',
    hcv: 'non_reactive',
    malaria: 'non_reactive',
    syphilis: 'non_reactive',
  } as const;

  it('clears only when all five tests are non-reactive', () => {
    expect(screeningVerdict(clear)).toBe('clear');
    expect(screeningVerdict({ ...clear, syphilis: 'pending' })).toBe('pending');
    expect(screeningVerdict({ ...clear, syphilis: undefined })).toBe('pending');
    expect(screeningVerdict({})).toBe('pending');
  });

  it('is reactive as soon as one test is, even with others pending', () => {
    expect(screeningVerdict({ hcv: 'reactive' })).toBe('reactive');
    expect(screeningVerdict({ ...clear, hiv: 'reactive' })).toBe('reactive');
  });
});

describe('expiry and suggestions', () => {
  const now = new Date('2026-12-25T06:00:00Z');
  const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000);

  it('flags bags inside the warning window', () => {
    expect(bagExpiry(inDays(5), now, 5)).toBe('expiring');
    expect(bagExpiry(inDays(5.1), now, 5)).toBe('ok');
    expect(bagExpiry(now, now, 5)).toBe('expired');
  });

  it('uses the national shelf lives, to the end of the last day', () => {
    const day0 = new Date('2026-12-01T00:00:00+05:30');
    const last = (c: Parameters<typeof defaultExpiry>[0]) =>
      defaultExpiry(c, day0).toLocaleString('sv', { timeZone: 'Asia/Kolkata' });
    expect(last('platelets')).toBe('2026-12-06 23:59:59');
    expect(last('whole_blood')).toBe('2027-01-05 23:59:59');
    expect(last('prbc')).toBe('2027-01-12 23:59:59');
    expect(last('ffp')).toBe('2027-12-01 23:59:59');
  });

  it('offers the own group first, then the earliest expiry', () => {
    const bag = (
      bagNo: string,
      group: BloodGroup,
      days: number,
      component = 'prbc' as const,
    ) => ({ bagNo, group, component, expiresAt: inDays(days) });
    const out = suggestBags(
      [
        bag('late', 'B+', 20),
        bag('other-soon', 'O-', 1),
        bag('soon', 'B+', 3),
        bag('expired', 'B+', -1),
        bag('wrong', 'A+', 2),
      ],
      'prbc',
      'B+',
      now,
    );
    expect(out.map((b) => b.bagNo)).toEqual(['soon', 'late', 'other-soon']);
  });

  it('reads barcodes the way they are printed', () => {
    expect(bagCode(' #bb-409 ')).toBe('BB-409');
    expect(bagCode('#bb-409')).toBe('BB-409');
  });
});

describe('storage temperature', () => {
  const fridge = { minC: 2, maxC: 6 };
  const at = (m: number) => new Date(Date.UTC(2026, 11, 25, 6, m));

  it('opens on the first reading out of range and keeps the worst one', () => {
    expect(trackExcursion(null, { at: at(0), tempC: 6 }, fridge)).toBeNull();
    const a = trackExcursion(null, { at: at(1), tempC: 7 }, fridge);
    expect(a).toEqual({ startedAt: at(1), worstC: 7 });
    const b = trackExcursion(a, { at: at(2), tempC: 9.5 }, fridge);
    const c = trackExcursion(b, { at: at(3), tempC: 6.4 }, fridge);
    expect(c).toEqual({ startedAt: at(1), worstC: 9.5 });
    // Colder than allowed counts too, when it is further out.
    expect(trackExcursion(a, { at: at(4), tempC: -3 }, fridge)?.worstC).toBe(
      -3,
    );
  });

  it('forgets a door opening, but keeps an alert until acknowledged', () => {
    const open = { startedAt: at(1), worstC: 8 };
    const back = { at: at(5), tempC: 4 };
    expect(trackExcursion(open, back, fridge)).toBeNull();
    const alerted = { ...open, alertedAt: at(3) };
    const ended = trackExcursion(alerted, back, fridge);
    expect(ended).toEqual({ ...alerted, endedAt: at(5) });
    expect(
      trackExcursion(ended, { at: at(9), tempC: 4 }, fridge)?.endedAt,
    ).toEqual(at(5));
    // Out again before anyone looked: still the same excursion.
    const again = trackExcursion(ended, { at: at(12), tempC: 7 }, fridge);
    expect(again?.startedAt).toEqual(at(1));
    expect(again?.endedAt).toBeUndefined();
    expect(
      trackExcursion({ ...alerted, ackAt: at(4) }, back, fridge),
    ).toBeNull();
  });

  it('has no lower limit for a freezer', () => {
    const freezer = { minC: null, maxC: -30 };
    expect(trackExcursion(null, { at: at(0), tempC: -80 }, freezer)).toBeNull();
    expect(
      trackExcursion(null, { at: at(0), tempC: -29.9 }, freezer),
    ).not.toBeNull();
    expect(rangeText(freezer)).toBe('-30 °C or colder');
    expect(rangeText(fridge)).toBe('2 °C to 6 °C');
  });
});
