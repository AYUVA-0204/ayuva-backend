/**
 * Calendar periods in India time (IST, UTC+05:30, no daylight saving), so that
 * "today", "this week" and "this month" on the admin dashboards begin at
 * midnight in India rather than at 05:30.
 */
export const IST_TIME_ZONE = 'Asia/Kolkata';

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The IST calendar date `at` falls on, as YYYY-MM-DD. */
export function istDateKey(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Midnight IST at the start of the day `at` falls on. */
export function istStartOfDay(at: Date): Date {
  const shifted = at.getTime() + IST_OFFSET_MS;
  return new Date(shifted - (shifted % DAY_MS) - IST_OFFSET_MS);
}

/** Midnight IST on the 1st of the month `at` falls in, or of an earlier month (`monthsBack`). */
export function istStartOfMonth(at: Date, monthsBack = 0): Date {
  const t = new Date(at.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - monthsBack, 1) - IST_OFFSET_MS);
}

/**
 * The starts of the last `count` days or weeks (weeks begin on Monday), oldest
 * first, ending with the one `now` is in. `key` is the IST date of each start:
 * the same text MongoDB gives for `$dateTrunc` then `$dateToString` in IST.
 */
export function istPeriodStarts(
  now: Date,
  period: 'daily' | 'weekly',
  count: number,
): { start: Date; key: string }[] {
  let last = istStartOfDay(now);
  if (period === 'weekly') {
    const weekday = new Date(last.getTime() + IST_OFFSET_MS).getUTCDay(); // 0 is Sunday
    last = new Date(last.getTime() - ((weekday + 6) % 7) * DAY_MS);
  }
  const step = (period === 'weekly' ? 7 : 1) * DAY_MS;
  return Array.from({ length: count }, (_, i) => {
    const start = new Date(last.getTime() - (count - 1 - i) * step);
    return { start, key: istDateKey(start) };
  });
}
