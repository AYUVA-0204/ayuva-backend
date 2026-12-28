import type { Types } from 'mongoose';
import { AppointmentStatus } from '../core/appointments/schemas/appointment.schema';
import { LabOrderStatus } from '../partner/lab/schemas/lab-order.schema';

/** Banners in the patient app: where they show, when they run and what counts as a result. */

export const AD_PLACEMENTS = ['home', 'explore', 'veda'] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];
export const PLACEMENT_NAME: Record<AdPlacement, string> = {
  home: 'Home Banner',
  explore: 'Explore Spotlight',
  veda: 'AYUVA Veda',
};

export const AD_REGIONS = ['IN', 'GB', 'AE'] as const;
export type AdRegion = (typeof AD_REGIONS)[number];
export const REGION_NAME: Record<AdRegion, string> = {
  IN: 'India',
  GB: 'UK',
  AE: 'UAE',
};

export const AD_TARGETS = ['test', 'provider', 'url'] as const;
export type AdTargetKind = (typeof AD_TARGETS)[number];

/** What a tap opens. */
export interface AdTarget {
  kind: AdTargetKind;
  /** The lab test or package, or the doctor, clinic, hospital or lab. */
  refId?: Types.ObjectId;
  /** With a test: the one lab it is for. Only bookings there count. */
  labId?: Types.ObjectId;
  url?: string;
}

export const AD_STATES = ['draft', 'on', 'paused'] as const;
export type AdState = (typeof AD_STATES)[number];
export const AD_STATUSES = [
  'draft',
  'scheduled',
  'live',
  'paused',
  'ended',
] as const;
export type AdStatus = (typeof AD_STATUSES)[number];

/** The same person counts once per banner in this time, however often it comes back on screen. */
export const COUNT_AGAIN_MS = 30 * 60_000;
/** A booking is put down to a banner tapped in the days before it. */
export const CREDIT_DAYS = 7;

export function adStatus(
  ad: { state: AdState; startsAt?: Date; endsAt?: Date },
  now = new Date(),
): AdStatus {
  if (ad.state === 'draft') return 'draft';
  if (ad.endsAt && ad.endsAt <= now) return 'ended';
  if (ad.state === 'paused') return 'paused';
  return ad.startsAt && ad.startsAt > now ? 'scheduled' : 'live';
}

/** What still has to be filled in before patients can see it. */
export function missingFromAd(ad: {
  cta: string;
  regions: readonly string[];
  target?: AdTarget;
}): string[] {
  return [
    !ad.cta && 'the button text',
    !ad.regions.length && 'at least one region',
    !ad.target && 'what the button opens',
  ].filter((m): m is string => !!m);
}

/** A public https page, or null. */
export function webLink(text: string): string | null {
  const url = URL.canParse(text) ? new URL(text) : null;
  const ok =
    url?.protocol === 'https:' &&
    url.hostname.includes('.') &&
    !url.username &&
    !url.password;
  return ok ? url.href : null;
}

const same = (a: string, b?: string) =>
  a.trim().toLowerCase() === b?.trim().toLowerCase();

/** Whether a booking is what the banner was for. A page outside the app can't lead to one we can see. */
export function leadsTo(
  target: AdTarget,
  booking: { providerId: string; reason?: string },
  testName?: string,
): boolean {
  if (target.kind === 'provider')
    return target.refId?.toString() === booking.providerId;
  return (
    target.kind === 'test' &&
    !!testName &&
    same(testName, booking.reason) &&
    (!target.labId || target.labId.toString() === booking.providerId)
  );
}

export interface AdStats {
  impressions: number;
  clicks: number;
  /** Made after a tap. */
  bookings: number;
  /** Of those: the visit took place, or the lab delivered the report. */
  completed: number;
  /** Fees and lab bills of the completed ones, in rupees. */
  value: number;
}

export const noStats = (): AdStats => ({
  impressions: 0,
  clicks: 0,
  bookings: 0,
  completed: 0,
  value: 0,
});

export const addStats = (list: AdStats[]): AdStats =>
  list.reduce(
    (sum, s) => ({
      impressions: sum.impressions + s.impressions,
      clicks: sum.clicks + s.clicks,
      bookings: sum.bookings + s.bookings,
      completed: sum.completed + s.completed,
      value: sum.value + s.value,
    }),
    noStats(),
  );

/** One booking a banner led to. `lab` is the order the lab opened for it, unless cancelled. */
export function bookingStats(
  booking: { status: AppointmentStatus; fee?: number },
  lab?: { status: LabOrderStatus; total: number },
): AdStats {
  const done =
    booking.status === AppointmentStatus.COMPLETED ||
    lab?.status === LabOrderStatus.DELIVERED;
  return {
    ...noStats(),
    bookings: 1,
    completed: done ? 1 : 0,
    value: done ? (lab?.total ?? booking.fee ?? 0) : 0,
  };
}
