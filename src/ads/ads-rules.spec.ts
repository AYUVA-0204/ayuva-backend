import { Types } from 'mongoose';
import { AppointmentStatus } from '../core/appointments/schemas/appointment.schema';
import { LabOrderStatus } from '../partner/lab/schemas/lab-order.schema';
import { adReport } from './ad-report';
import {
  addStats,
  adStatus,
  bookingStats,
  leadsTo,
  missingFromAd,
  noStats,
  webLink,
  type AdTarget,
} from './ads-rules';

const now = new Date('2026-12-25T10:00:00Z');
const at = (iso: string) => new Date(iso);

describe('adStatus', () => {
  it.each([
    ['draft', { state: 'draft', startsAt: at('2026-12-01') }],
    ['live', { state: 'on' }],
    ['live', { state: 'on', startsAt: now, endsAt: at('2026-12-26') }],
    ['scheduled', { state: 'on', startsAt: at('2026-12-26') }],
    ['paused', { state: 'paused', startsAt: at('2026-12-26') }],
    ['ended', { state: 'on', endsAt: now }],
    ['ended', { state: 'paused', endsAt: at('2026-12-24') }],
  ] as const)('%s', (status, ad) => {
    expect(adStatus(ad, now)).toBe(status);
  });
});

describe('missingFromAd', () => {
  it('names each gap, and nothing once it is complete', () => {
    expect(missingFromAd({ cta: '', regions: [] })).toEqual([
      'the button text',
      'at least one region',
      'what the button opens',
    ]);
    const target: AdTarget = { kind: 'url', url: 'https://ayuva.app/' };
    expect(missingFromAd({ cta: 'Go', regions: ['IN'], target })).toEqual([]);
  });
});

describe('webLink', () => {
  it.each([
    [
      'https://apollo.example/checkup?x=1',
      'https://apollo.example/checkup?x=1',
    ],
    ['http://apollo.example', null],
    ['apollo.example', null],
    ['javascript:alert(1)', null],
    ['https://localhost/x', null],
    ['https://ayuva.app@evil.example/', null],
    ['', null],
  ])('%s', (text, link) => {
    expect(webLink(text)).toBe(link);
  });
});

describe('leadsTo', () => {
  const [doctor, lab, other, test] = Array.from(
    { length: 4 },
    () => new Types.ObjectId(),
  );
  const to = (id: Types.ObjectId, reason?: string) => ({
    providerId: id.toString(),
    reason,
  });

  it('a doctor or clinic: any booking with them', () => {
    const target: AdTarget = { kind: 'provider', refId: doctor };
    expect(leadsTo(target, to(doctor))).toBe(true);
    expect(leadsTo(target, to(other))).toBe(false);
  });

  it('a test: that test, at any lab', () => {
    const target: AdTarget = { kind: 'test', refId: test };
    expect(
      leadsTo(target, to(lab, 'full body checkup '), 'Full Body Checkup'),
    ).toBe(true);
    expect(leadsTo(target, to(lab, 'HbA1c'), 'Full Body Checkup')).toBe(false);
    expect(leadsTo(target, to(lab), 'Full Body Checkup')).toBe(false);
    // The test was deleted.
    expect(leadsTo(target, to(lab, undefined), undefined)).toBe(false);
  });

  it('a test at one lab: not the same test elsewhere', () => {
    const target: AdTarget = { kind: 'test', refId: test, labId: lab };
    expect(leadsTo(target, to(lab, 'HbA1c'), 'HbA1c')).toBe(true);
    expect(leadsTo(target, to(other, 'HbA1c'), 'HbA1c')).toBe(false);
  });

  it('a web page: never', () => {
    const target: AdTarget = { kind: 'url', url: 'https://apollo.example/' };
    expect(leadsTo(target, to(doctor, 'HbA1c'), 'HbA1c')).toBe(false);
  });
});

describe('bookingStats', () => {
  const { COMPLETED, CONFIRMED, CANCELLED_BY_PATIENT } = AppointmentStatus;

  it('a visit that took place is worth its fee', () => {
    expect(bookingStats({ status: COMPLETED, fee: 800 })).toEqual({
      ...noStats(),
      bookings: 1,
      completed: 1,
      value: 800,
    });
    expect(bookingStats({ status: COMPLETED }).value).toBe(0);
  });

  it('one still to come, or cancelled, is a booking and no more', () => {
    for (const status of [CONFIRMED, CANCELLED_BY_PATIENT])
      expect(bookingStats({ status, fee: 800 })).toEqual({
        ...noStats(),
        bookings: 1,
      });
  });

  it('a lab booking is done when the report is delivered, and worth the lab’s bill', () => {
    const lab = { status: LabOrderStatus.DELIVERED, total: 1499 };
    expect(bookingStats({ status: CONFIRMED, fee: 0 }, lab)).toMatchObject({
      completed: 1,
      value: 1499,
    });
    expect(
      bookingStats(
        { status: CONFIRMED },
        { ...lab, status: LabOrderStatus.PROCESSING },
      ),
    ).toMatchObject({ completed: 0, value: 0 });
  });
});

describe('adReport', () => {
  const ad = {
    title: 'Full body checkup',
    sponsor: 'Metropolis',
    placement: 'home',
    regions: ['IN', 'GB'],
    target: { name: 'Full Body Checkup at Metropolis' },
    startsAt: at('2026-12-20T00:00:00Z'),
    endsAt: null,
  } as const;
  const quiet = { day: '2026-12-24', ...noStats() };
  const busy = {
    ...quiet,
    day: '2026-12-25',
    impressions: 1200,
    clicks: 90,
    bookings: 4,
    completed: 3,
    value: 4497,
  };

  it('makes a PDF, also for a banner nobody has seen', () => {
    for (const days of [[quiet, busy], [quiet]]) {
      const pdf = adReport({ ...ad, regions: [...ad.regions] }, days);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('adds up', () => {
    expect(addStats([busy, busy, quiet])).toMatchObject({
      impressions: 2400,
      completed: 6,
    });
  });
});
