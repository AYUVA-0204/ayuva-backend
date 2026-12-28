/**
 * Daily dose times from how a doctor writes a frequency ("1-0-1", "twice
 * daily", "BD", "TDS", "at bedtime"), for the patient's reminders in the app.
 * Anything that isn't a daily pattern (weekly, as needed, unclear) has no
 * times: it's listed without reminders rather than guessed at.
 */

const MORNING = '08:00';
const AFTERNOON = '14:00';
const EVENING = '18:00';
const NIGHT = '21:00';

/** Checked first, so "1-0-0 weekly" or "every 6 hours if fever" is never read as a daily dose. */
const NOT_DAILY =
  /\b(sos|prn|stat|if|when|as needed|as required|alternate|every other day)\b|week|month/;

const COUNTS: [RegExp, string[]][] = [
  [
    /\b(qid|qds|q6h|four times|4 times|every 6 hours)\b/,
    [MORNING, '13:00', EVENING, '22:00'],
  ],
  [
    /\b(tds|tid|q8h|three times|thrice|3 times|every 8 hours)\b/,
    [MORNING, AFTERNOON, NIGHT],
  ],
  [
    /\b(bd|bid|q12h|twice|two times|2 times|every 12 hours)\b/,
    [MORNING, '20:00'],
  ],
  // Any other count, such as five times a day.
  [/\btimes\b|\bhourly\b|\bevery \S+ hours?\b/, []],
];

const DAY_PARTS: [RegExp, string][] = [
  [/\b(morning|breakfast)\b/, MORNING],
  [/\b(noon|afternoon|lunch)\b/, AFTERNOON],
  [/\bevening\b/, EVENING],
  [/\b(hs|night|nocte|bedtime|bed time|dinner)\b/, NIGHT],
];

export function doseTimes(frequency: string | null | undefined): string[] {
  const text = (frequency ?? '').trim().toLowerCase();
  if (!text || NOT_DAILY.test(text)) return [];
  // 1-0-1 (morning, afternoon, night) or 1-1-1-1 (with an evening dose).
  const parts = /^(\d|½|1\/2|0\.5)(?:\s*-\s*(\d|½|1\/2|0\.5)){2,3}/.exec(
    text,
  )?.[0];
  if (parts) {
    const slots = parts.split('-').map((p) => p.trim() !== '0');
    const at =
      slots.length === 4
        ? [MORNING, AFTERNOON, EVENING, NIGHT]
        : [MORNING, AFTERNOON, NIGHT];
    return at.filter((_, i) => slots[i]);
  }
  const count = COUNTS.find(([re]) => re.test(text));
  if (count) return count[1];
  const named = DAY_PARTS.filter(([re]) => re.test(text)).map(([, at]) => at);
  if (named.length) return named;
  // "Once" on its own may be a single dose.
  return /\b(od|qd|daily|every day|a day|per day)\b/.test(text)
    ? [MORNING]
    : [];
}
