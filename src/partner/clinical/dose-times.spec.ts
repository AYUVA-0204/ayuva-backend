import { doseTimes } from './dose-times';

describe('doseTimes', () => {
  it.each([
    ['1-0-1', ['08:00', '21:00']],
    ['1 - 1 - 1', ['08:00', '14:00', '21:00']],
    ['0-0-1 after food', ['21:00']],
    ['½-0-½', ['08:00', '21:00']],
    ['1-1-1-1', ['08:00', '14:00', '18:00', '21:00']],
    ['Twice daily', ['08:00', '20:00']],
    ['BD', ['08:00', '20:00']],
    ['TDS', ['08:00', '14:00', '21:00']],
    ['Once daily', ['08:00']],
    ['Once daily at bedtime', ['21:00']],
    ['QID', ['08:00', '13:00', '18:00', '22:00']],
    ['Once daily after lunch', ['14:00']],
    ['Once daily, half an hour before breakfast', ['08:00']],
    ['After breakfast and dinner', ['08:00', '21:00']],
  ])('%s', (text, times) => expect(doseTimes(text)).toEqual(times));

  it.each([
    'SOS',
    '1-1-1 SOS',
    'as needed',
    'Every 6 hours if fever',
    'Weekly',
    '1-0-0 weekly',
    'once a week',
    'every other day',
    'once every 3 days',
    'once',
    '5 times daily',
    '',
    'per chart',
    null,
  ])('sets no reminder times for %s', (text) =>
    expect(doseTimes(text)).toEqual([]),
  );
});
