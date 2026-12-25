/**
 * Blood bank rules: which bag may go to which patient, how long a bag lasts,
 * how it must be stored, and when its infection screening lets it out of
 * quarantine. Figures follow the national Standards for Blood Centres (NBTC)
 * and Schedule F Part XII-B of the Drugs and Cosmetics Rules.
 */

export const BLOOD_GROUPS = [
  'A+',
  'A-',
  'B+',
  'B-',
  'O+',
  'O-',
  'AB+',
  'AB-',
] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

/** Reads a group as people write it in a profile: "O positive", "b +ve", "AB-". */
export function parseGroup(raw?: string | null): BloodGroup | null {
  const s = (raw ?? '')
    .toUpperCase()
    .replace(/[\s()]/g, '')
    .replace(/(POSITIVE|POS|\+VE)$/, '+')
    .replace(/(NEGATIVE|NEG|[-−]VE|−)$/, '-')
    .replace(/^0/, 'O');
  return BLOOD_GROUPS.find((g) => g === s) ?? null;
}

export const BLOOD_COMPONENTS = [
  'whole_blood',
  'prbc',
  'platelets',
  'ffp',
] as const;
export type BloodComponent = (typeof BLOOD_COMPONENTS)[number];

export const COMPONENT_LABEL: Record<BloodComponent, string> = {
  whole_blood: 'Whole blood',
  prbc: 'Packed RBC',
  platelets: 'Platelets',
  ffp: 'FFP',
};

/** Added to the donation's bag number when one donation becomes several bags. */
export const COMPONENT_SUFFIX: Record<BloodComponent, string> = {
  whole_blood: 'WB',
  prbc: 'RBC',
  platelets: 'PLT',
  ffp: 'FFP',
};

/** CPDA-1 whole blood, red cells in additive solution, agitated platelets, plasma at −30 °C or colder. */
export const SHELF_LIFE_DAYS: Record<BloodComponent, number> = {
  whole_blood: 35,
  prbc: 42,
  platelets: 5,
  ffp: 365,
};

export const STORAGE_KINDS = ['fridge', 'freezer', 'agitator'] as const;
export type StorageKind = (typeof STORAGE_KINDS)[number];

/** Where each component is kept. */
export const STORED_IN: Record<BloodComponent, StorageKind> = {
  whole_blood: 'fridge',
  prbc: 'fridge',
  platelets: 'agitator',
  ffp: 'freezer',
};

/** Red cells are cross-matched with the patient's serum; plasma and platelets are only group-checked. */
export const NEEDS_CROSS_MATCH = (c: BloodComponent) =>
  c === 'whole_blood' || c === 'prbc';

export const TTI_TESTS = [
  'hiv',
  'hbsag',
  'hcv',
  'malaria',
  'syphilis',
] as const;
export type TtiTest = (typeof TTI_TESTS)[number];
export const TTI_LABEL: Record<TtiTest, string> = {
  hiv: 'HIV',
  hbsag: 'HBsAg',
  hcv: 'HCV',
  malaria: 'Malaria',
  syphilis: 'Syphilis',
};
export type TtiResult = 'pending' | 'non_reactive' | 'reactive';

/** Any reactive test condemns the donation; anything untested keeps it locked. */
export function screeningVerdict(
  results: Partial<Record<TtiTest, TtiResult | undefined>>,
): 'clear' | 'reactive' | 'pending' {
  const all = TTI_TESTS.map((t) => results[t] ?? 'pending');
  if (all.includes('reactive')) return 'reactive';
  return all.every((r) => r === 'non_reactive') ? 'clear' : 'pending';
}

const abo = (g: BloodGroup) => g.replace(/[+-]$/, '');
const rhPositive = (g: BloodGroup) => g.endsWith('+');
/** Does everything on the donor's red cells already exist in the recipient? */
const redCellsFit = (donor: string, recipient: string) =>
  donor === 'O' || donor === recipient || recipient === 'AB';

export interface Compatibility {
  /** `caution` needs the technician's recorded reason; `incompatible` is a hard stop. */
  level: 'match' | 'compatible' | 'caution' | 'incompatible';
  reason: string;
}

/**
 * May this bag go to this patient?
 * - Red cells: ABO-compatible, and only Rh-negative for an Rh-negative patient.
 * - Whole blood carries plasma too, so its ABO group must be the patient's own.
 * - Plasma works the other way round (AB suits everyone); Rh doesn't matter.
 * - Platelets should be the same group; in a shortage any group may be used
 *   when no red cells are visible, so those are a caution, not a stop.
 */
export function compatibility(
  component: BloodComponent,
  patient: BloodGroup,
  bag: BloodGroup,
): Compatibility {
  if (patient === bag) return { level: 'match', reason: `Same group (${bag})` };
  const [p, b] = [abo(patient), abo(bag)];
  const rhClash = rhPositive(bag) && !rhPositive(patient);
  const stop = (reason: string): Compatibility => ({
    level: 'incompatible',
    reason,
  });
  const fits: Compatibility = {
    level: 'compatible',
    reason: `${bag} is compatible with a ${patient} patient`,
  };
  if (component === 'ffp')
    // The plasma's antibodies must not attack the patient's red cells.
    return redCellsFit(p, b)
      ? fits
      : stop(`${bag} plasma can't be given to a ${patient} patient`);
  if (component === 'platelets')
    return redCellsFit(p, b) && !rhClash
      ? fits
      : {
          level: 'caution',
          reason: `${bag} platelets are out of group for a ${patient} patient: only in a shortage, with no visible red cells`,
        };
  if (component === 'whole_blood' && p !== b)
    return stop(
      `Whole blood must be the patient's own ABO group: the bag is ${bag}, the patient ${patient}`,
    );
  if (!redCellsFit(b, p))
    return stop(`${bag} red cells can't be given to a ${patient} patient`);
  if (rhClash)
    return stop(
      `The patient is Rh-negative (${patient}) and the bag is Rh-positive (${bag})`,
    );
  return fits;
}

const DAY = 86_400_000;

export type BagExpiry = 'expired' | 'expiring' | 'ok';

/** Bags within `warnDays` of expiry are flagged. A bag expires at a moment, not at the end of a month. */
export function bagExpiry(
  expiresAt: Date,
  now: Date,
  warnDays: number,
): BagExpiry {
  const left = expiresAt.getTime() - now.getTime();
  if (left <= 0) return 'expired';
  return left <= warnDays * DAY ? 'expiring' : 'ok';
}

/**
 * The last moment of the bag's final day. The day of collection is day 0, so
 * platelets collected on the 1st may be used until midnight on the 6th.
 * `collectedOn` is the local start of the collection day.
 */
export const lastUse = (collectedOn: Date, days: number) =>
  new Date(collectedOn.getTime() + (days + 1) * DAY - 1);
export const defaultExpiry = (component: BloodComponent, collectedOn: Date) =>
  lastUse(collectedOn, SHELF_LIFE_DAYS[component]);

/** `null` means no limit on that side: a freezer can't be too cold. */
export interface TempRange {
  minC: number | null;
  maxC: number | null;
}

/** How far outside the range, in °C; 0 when inside. */
export function degreesOut(tempC: number, r: TempRange): number {
  if (r.maxC !== null && tempC > r.maxC) return tempC - r.maxC;
  if (r.minC !== null && tempC < r.minC) return r.minC - tempC;
  return 0;
}

export function rangeText(r: TempRange): string {
  if (r.minC === null) return `${r.maxC} °C or colder`;
  return `${r.minC} °C to ${r.maxC} °C`;
}

export interface Excursion {
  startedAt: Date;
  worstC: number;
  alertedAt?: Date;
  endedAt?: Date;
  ackAt?: Date;
  ackByName?: string;
  ackNote?: string;
}

/**
 * The excursion after one more reading. It opens on the first reading out of
 * range and closes on the first one back in range. One that raised an alert
 * stays until someone acknowledges it; a door opened for a moment, which never
 * raised one, is dropped. Going out again before it was acknowledged is the
 * same excursion.
 */
export function trackExcursion(
  prev: Excursion | null | undefined,
  reading: { at: Date; tempC: number },
  range: TempRange,
): Excursion | null {
  const out = degreesOut(reading.tempC, range);
  if (!out) {
    if (!prev || !prev.alertedAt || prev.ackAt) return null;
    return { ...prev, endedAt: prev.endedAt ?? reading.at };
  }
  if (!prev) return { startedAt: reading.at, worstC: reading.tempC };
  const open: Excursion = {
    ...prev,
    worstC: out > degreesOut(prev.worstC, range) ? reading.tempC : prev.worstC,
  };
  delete open.endedAt;
  return open;
}

const RANK = { match: 0, compatible: 1, caution: 2, incompatible: 3 } as const;

/**
 * Bags to offer for a request: the patient's own group first, then other
 * compatible groups, each first-expiry-first-out. Expired and incompatible
 * bags are never offered.
 */
export function suggestBags<
  T extends { group: BloodGroup; component: BloodComponent; expiresAt: Date },
>(
  bags: T[],
  component: BloodComponent,
  patient: BloodGroup | null,
  now: Date,
): (T & { fit: Compatibility | null })[] {
  return bags
    .filter((b) => b.component === component && b.expiresAt > now)
    .map((b) => ({
      ...b,
      fit: patient ? compatibility(component, patient, b.group) : null,
    }))
    .filter((b) => b.fit?.level !== 'incompatible')
    .sort(
      (x, y) =>
        (x.fit ? RANK[x.fit.level] : 0) - (y.fit ? RANK[y.fit.level] : 0) ||
        x.expiresAt.getTime() - y.expiresAt.getTime(),
    );
}

/** A barcode as scanned or typed: no spaces, upper case, "#" from a printed label dropped. */
export const bagCode = (raw: string) =>
  raw.replace(/\s+/g, '').replace(/^#/, '').toUpperCase();
