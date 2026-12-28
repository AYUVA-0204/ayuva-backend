/**
 * The visit in three plain-English points for the patient's app, made by fixed
 * rules from what the doctor wrote on the prescription (no AI): what the doctor
 * found, which medicines to take and when, and what happens next. It only
 * re-words the prescription; it never adds advice of its own.
 */

export interface PlainSummaryInput {
  diagnoses: string[];
  items: {
    medicine: string;
    strength?: string | null;
    frequency?: string | null;
    duration?: string | null;
    instructions?: string | null;
  }[];
  investigations: string[];
  /** yyyy-mm-dd or a Date */
  followUpDate?: string | Date | null;
}

const FREQUENCY: Record<string, string> = {
  '1-0-1': 'morning and night',
  '1-1-1': 'morning, afternoon and night',
  '1-0-0': 'every morning',
  '0-1-0': 'every afternoon',
  '0-0-1': 'every night',
  '1-1-0': 'morning and afternoon',
  '0-1-1': 'afternoon and night',
  '1-1-1-1': '4 times a day',
  OD: 'once a day',
  QD: 'once a day',
  BD: 'twice a day',
  BID: 'twice a day',
  TDS: '3 times a day',
  TID: '3 times a day',
  QID: '4 times a day',
  HS: 'at bedtime',
  SOS: 'only when needed',
  PRN: 'only when needed',
  STAT: 'once, straight away',
  WEEKLY: 'once a week',
  'ONCE WEEKLY': 'once a week',
  'ALTERNATE DAYS': 'every other day',
  'TAPERING DOSE': 'in a reducing dose, as your doctor explained',
};

const INSTRUCTION: Record<string, string> = {
  AC: 'before food',
  PC: 'after food',
  'BEFORE FOOD': 'before food',
  'AFTER FOOD': 'after food',
  'EMPTY STOMACH': 'on an empty stomach',
  'WITH FOOD': 'with food',
};

const clean = (s: string | null | undefined) => (s ?? '').trim();

function when(frequency: string): string {
  const f = clean(frequency);
  return FREQUENCY[f.toUpperCase()] ?? f;
}

function howLong(duration: string): string {
  const d = clean(duration);
  if (!d) return '';
  if (/^(continue|ongoing|long term|lifelong)$/i.test(d))
    return 'until your doctor tells you to stop';
  return /^\d/.test(d) ? `for ${d}` : d;
}

function withFood(instructions: string): string {
  const i = clean(instructions);
  if (!i) return '';
  const known = INSTRUCTION[i.toUpperCase()];
  if (known) return known;
  // Long free text stays on the prescription itself.
  return i.length <= 40 ? i.toLowerCase() : '';
}

function list(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

const fmtDate = (d: string | Date) => {
  const date =
    typeof d === 'string' ? new Date(`${d.slice(0, 10)}T00:00:00Z`) : d;
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
};

/** Always three points, in this order: found, medicines, next. */
export function plainSummary(rx: PlainSummaryInput): [string, string, string] {
  const found = rx.diagnoses.map(clean).filter(Boolean);
  const first =
    found.length === 0
      ? 'Your doctor has written up your visit. The prescription is in your Medical Vault.'
      : found.length <= 3
        ? `What the doctor found: ${list(found)}.`
        : `What the doctor found: ${list(found.slice(0, 2))}, and ${found.length - 2} more.`;

  const medicines = rx.items.filter((i) => clean(i.medicine));
  const lines = medicines.map((i) =>
    [
      [clean(i.medicine), clean(i.strength)].filter(Boolean).join(' '),
      when(i.frequency ?? ''),
      withFood(i.instructions ?? ''),
      howLong(i.duration ?? ''),
    ]
      .filter(Boolean)
      .join(' '),
  );
  const second =
    lines.length === 0
      ? 'No medicines this time.'
      : lines.length <= 3
        ? `Take ${lines.join('; ')}.`
        : `Take ${lines.slice(0, 2).join('; ')}; and ${lines.length - 2} more medicines. All ${lines.length} are on the prescription in your Medical Vault.`;

  const tests = rx.investigations.map(clean).filter(Boolean);
  const review = rx.followUpDate ? fmtDate(rx.followUpDate) : '';
  const next = [
    tests.length
      ? `Get ${tests.length === 1 ? 'this test' : 'these tests'} done: ${list(tests.slice(0, 5))}${tests.length > 5 ? ` and ${tests.length - 5} more` : ''}.`
      : '',
    review ? `See your doctor again on ${review}.` : '',
  ].filter(Boolean);
  const third = next.length
    ? next.join(' ')
    : 'No tests or review visit this time. Contact your doctor if you feel worse or do not get better.';
  return [first, second, third];
}
