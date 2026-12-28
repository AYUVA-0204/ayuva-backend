import { PdfBuilder } from '../common/pdf/simple-pdf';
import { istDateKey } from '../common/utils/ist-calendar';
import {
  addStats,
  COUNT_AGAIN_MS,
  CREDIT_DAYS,
  PLACEMENT_NAME,
  REGION_NAME,
  type AdPlacement,
  type AdRegion,
  type AdStats,
} from './ads-rules';

const whole = (n: number) => n.toLocaleString('en-IN');
const rupees = (n: number) => `Rs. ${whole(Math.round(n))}`;
const day = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
/** Clicks for every hundred impressions. */
const clickRate = (s: AdStats) =>
  s.impressions ? `${((s.clicks / s.impressions) * 100).toFixed(1)}%` : '—';

/** How the numbers are made, in the words a sponsor needs. */
const COUNTING: [string, string][] = [
  [
    'Impression',
    `the banner was on a patient’s screen for at least a second. The same person counts again only after ${COUNT_AGAIN_MS / 60_000} minutes.`,
  ],
  ['Click', 'a patient tapped it, counted the same way.'],
  [
    'Booking',
    `made in the AYUVA app by someone who had tapped this banner in the ${CREDIT_DAYS} days before, for what it offers. If they tapped several, the last one gets the booking.`,
  ],
  [
    'Completed',
    'of those bookings, the visits that took place and the lab reports that were delivered.',
  ],
  ['Value', 'the fees and lab bills recorded for the completed bookings.'],
];

/** A banner's results, to hand to the hospital or lab that sponsored it. */
export function adReport(
  ad: {
    title: string;
    sponsor: string;
    placement: AdPlacement;
    regions: AdRegion[];
    target: { name: string } | null;
    startsAt: Date | null;
    endsAt: Date | null;
  },
  days: (AdStats & { day: string })[],
): Buffer {
  const total = addStats(days);
  const active = days.filter((d) => d.impressions || d.clicks || d.bookings);
  const date = (at: Date | null) => (at ? day(istDateKey(at)) : '—');
  const pdf = new PdfBuilder({ title: `Banner report: ${ad.title}` })
    .banner('AYUVA', 'Banner report')
    .text(ad.title, { size: 16, font: 'bold', gapAfter: 8 })
    .keyValues(
      [
        ['Sponsor', ad.sponsor || 'AYUVA'],
        ['Shown in', PLACEMENT_NAME[ad.placement]],
        ['Region', ad.regions.map((r) => REGION_NAME[r]).join(', ')],
        ['Opens', ad.target?.name ?? '—'],
        ['Runs from', date(ad.startsAt)],
        ['Until', date(ad.endsAt)],
      ],
      3,
    )
    .heading(`Results, ${day(days[0].day)} to ${day(days.at(-1)!.day)}`)
    .keyValues(
      [
        ['Impressions', whole(total.impressions)],
        ['Clicks', whole(total.clicks)],
        ['Click rate', clickRate(total)],
        ['Bookings', whole(total.bookings)],
        ['Completed', whole(total.completed)],
        ['Value of completed', rupees(total.value)],
      ],
      3,
    )
    .heading('Day by day');
  if (active.length)
    pdf.table(
      [
        { header: 'Day', width: 0.22 },
        { header: 'Impressions', width: 0.17, align: 'right' },
        { header: 'Clicks', width: 0.12, align: 'right' },
        { header: 'Click rate', width: 0.14, align: 'right' },
        { header: 'Bookings', width: 0.17, align: 'right' },
        { header: 'Completed', width: 0.18, align: 'right' },
      ],
      active.map((d) => [
        day(d.day),
        whole(d.impressions),
        whole(d.clicks),
        clickRate(d),
        whole(d.bookings),
        whole(d.completed),
      ]),
    );
  else pdf.text('Nothing was counted in this period.');
  pdf.heading('How this is counted');
  for (const [word, meaning] of COUNTING) pdf.text(`${word}: ${meaning}`);
  return pdf
    .text(
      'Days are India time. Days with no activity are left out of the table. AYUVA chooses who sees a banner by region only, never by health information, and this report contains no patient details.',
      { color: pdf.colors.muted },
    )
    .footer(`AYUVA banner report, made on ${day(istDateKey(new Date()))}`)
    .build();
}
