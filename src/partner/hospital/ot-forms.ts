import { ingredientsOf } from '../clinical/rx-safety';

/** Rules behind the pre-op forms and the antibiotic log of a theatre case. */

/** The operation as a form names it: "Total knee replacement (left side)". */
export const operationName = (c: { procedure: string; side: string }) =>
  c.side === 'na'
    ? c.procedure
    : `${c.procedure} (${c.side === 'bilateral' ? 'both sides' : `${c.side} side`})`;

// ── Marking the operative site ──────────────────────────────────────────────

/** Outlines a site can be marked on (sketch-templates.ts); all have the midline at x = 200. */
export const SITE_TEMPLATES = ['body-front', 'body-back', 'head'] as const;
const MIDLINE = 200;
/** A mark this close to the middle isn't on either side. */
const MIDLINE_BAND = 6;

export type MarkedSide = 'left' | 'right' | 'bilateral';

/** The patient's side the marks are on; null when they're all on the midline. */
export function markedSide(
  template: string,
  marks: number[],
): MarkedSide | null {
  // Facing us, the patient's right is on our left; from behind it's the other way.
  const viewerLeft = template === 'body-back' ? 'left' : 'right';
  const viewerRight = viewerLeft === 'left' ? 'right' : 'left';
  const sides = new Set<'left' | 'right'>();
  for (let i = 0; i + 1 < marks.length; i += 2) {
    if (marks[i] < MIDLINE - MIDLINE_BAND) sides.add(viewerLeft);
    else if (marks[i] > MIDLINE + MIDLINE_BAND) sides.add(viewerRight);
  }
  if (sides.size === 2) return 'bilateral';
  return [...sides][0] ?? null;
}

/** Why these marks don't fit the side the case is booked for, or null when they do. */
export function siteMarkProblem(
  booked: string,
  template: string,
  marks: number[],
): string | null {
  if (!marks.length || marks.length % 2) return 'Mark the site on the diagram';
  if (booked === 'na') return null;
  const marked = markedSide(template, marks);
  if (marked === booked) return null;
  const name = (s: string) => (s === 'bilateral' ? 'both sides' : `the ${s}`);
  return `The case is booked for ${name(booked)}, but the marks are on ${marked ? name(marked) : 'the midline'}`;
}

// ── Antibiotic and allergy ──────────────────────────────────────────────────

/** Antibiotic families, told by the generic name, the family's own name or a common hospital brand. */
const FAMILIES: [RegExp, string][] = [
  [/cillin|clav|pip\W?taz|tazocin|zosyn|unasyn/, 'penicillins'],
  [/cef|ceph|reflin|magnex/, 'cephalosporins'],
  [/penem/, 'carbapenems'],
  [/floxacin|quinolone/, 'quinolones'],
  [
    /gentamicin|amikacin|tobramycin|netilmicin|aminoglycoside/,
    'aminoglycosides',
  ],
  [/vancomycin|teicoplanin|glycopeptide/, 'glycopeptides'],
  [/clindamycin|lincomycin/, 'lincosamides'],
  [/thromycin|macrolide/, 'macrolides'],
  [/nidazole/, 'nitroimidazoles'],
  [/sul(f|ph)a\b|sul(f|ph)(onamide|ameth)|trimoxazole/, 'sulfonamides'],
];
const BETA_LACTAMS = ['penicillins', 'cephalosporins', 'carbapenems'];

const known = (text: string) =>
  [text, ...ingredientsOf(text)].join(' ').toLowerCase();

function families(text: string): string[] {
  const t = known(text);
  return /beta[\s-]?lactam/.test(t)
    ? BETA_LACTAMS
    : FAMILIES.filter(([rx]) => rx.test(t)).map(([, name]) => name);
}

/** Names inside free text: "Inj. Vancomycin 1 g" → vancomycin. */
const names = (text: string): string[] => known(text).match(/[a-z]{5,}/g) ?? [];

/**
 * What the patient's allergies say about this antibiotic, or null. Not
 * exhaustive: no warning never means it is safe to give.
 */
export function antibioticAllergy(
  antibiotic: string,
  allergies: string[],
): string | null {
  const given = families(antibiotic);
  let caution: string | null = null;
  for (const allergy of allergies) {
    const to = families(allergy);
    if (names(allergy).some((n) => names(antibiotic).includes(n)))
      return `The patient is recorded as allergic to ${allergy}`;
    const shared = given.find((f) => to.includes(f));
    if (shared)
      return `The patient is recorded as allergic to ${allergy}. ${antibiotic} is one of the same family (${shared})`;
    if (
      given.some((f) => BETA_LACTAMS.includes(f)) &&
      to.some((f) => BETA_LACTAMS.includes(f))
    )
      caution = `The patient is recorded as allergic to ${allergy}. ${antibiotic} is a related antibiotic (beta-lactam), and a few of these patients react to it too`;
  }
  return caution;
}
