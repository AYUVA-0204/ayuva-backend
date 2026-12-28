import {
  istDateKey,
  istPeriodStarts,
  istStartOfDay,
  istStartOfMonth,
} from './ist-calendar';

describe('ist-calendar', () => {
  // Monday 14 Dec 2026, 02:00 in India (Sunday 13 Dec, 20:30 UTC).
  const earlyMonday = new Date('2026-12-13T20:30:00.000Z');

  it('dates a moment by the calendar in India, not UTC', () => {
    expect(istDateKey(earlyMonday)).toBe('2026-12-14');
    expect(istStartOfDay(earlyMonday).toISOString()).toBe('2026-12-13T18:30:00.000Z');
  });

  it('starts a month at midnight in India on the 1st, also for earlier months', () => {
    expect(istStartOfMonth(earlyMonday).toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(istStartOfMonth(new Date('2026-01-10T10:00:00Z'), 1).toISOString()).toBe(
      '2025-11-30T18:30:00.000Z',
    );
  });

  it('lists days oldest first, ending with today', () => {
    const days = istPeriodStarts(earlyMonday, 'daily', 3);
    expect(days.map((d) => d.key)).toEqual(['2026-12-12', '2026-12-13', '2026-12-14']);
    expect(days[2].start.toISOString()).toBe('2026-12-13T18:30:00.000Z');
  });

  it('lists weeks from Monday, ending with the current week', () => {
    // Sunday 20 Dec 2026, 23:00 in India: still the week of Monday 14 Dec.
    const weeks = istPeriodStarts(new Date('2026-12-20T17:30:00.000Z'), 'weekly', 3);
    expect(weeks.map((w) => w.key)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
    expect(weeks.every((w) => new Date(`${w.key}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
  });
});
