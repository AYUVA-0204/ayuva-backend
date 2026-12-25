import { TransactionStatus } from '../../core/payments/schemas/transaction.schema';
import { ProviderCategory } from '../../core/providers/schemas/provider.schema';
import { IST_TIME_ZONE } from '../../common/utils/ist-calendar';

/**
 * Finance figures for the admin Finance page, worked out from the payments
 * themselves. Until 14 Dec 2026 the page showed sample numbers and sample
 * partners (Apollo Spectra, Manipal, Dr. Lal PathLabs).
 */

type Id = { toString(): string };

export interface LedgerPayment {
  _id: Id;
  providerId?: Id | null;
  amount?: number;
  refundAmount?: number;
  status: string;
  settlementStatus?: string;
  paidAt?: Date;
  createdAt?: Date;
  settledAt?: Date;
}

export interface LedgerPartner {
  _id: Id;
  name?: string;
  type?: string;
  platformFeePercent?: number;
}

/** Payments whose money AYUVA kept, in full or in part. */
export const COLLECTED_STATUSES = [
  TransactionStatus.SUCCESSFUL,
  TransactionStatus.PARTIALLY_REFUNDED,
];

/** Payments that were taken at some point, refunded ones included. */
export const TAKEN_STATUSES = [...COLLECTED_STATUSES, TransactionStatus.REFUNDED];

const isCollected = (status: string) => (COLLECTED_STATUSES as string[]).includes(status);
const isTaken = (status: string) => (TAKEN_STATUSES as string[]).includes(status);

const round2 = (n: number) => Math.round(n * 100) / 100;

const dateFmt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: IST_TIME_ZONE,
});

function refunded(t: LedgerPayment): number {
  if (t.status === TransactionStatus.REFUNDED) return t.refundAmount ?? t.amount ?? 0;
  return t.refundAmount ?? 0;
}

/** What a payment leaves after refunds, AYUVA's fee on that, and the partner's share. */
export function splitPayment(t: LedgerPayment, feePercent: number) {
  const kept = Math.max(0, (t.amount ?? 0) - refunded(t));
  const fee = (kept * feePercent) / 100;
  return { kept, fee, payout: kept - fee };
}

export function recipientType(type?: string): 'hospital' | 'lab' | 'provider' {
  if (type === ProviderCategory.DIAGNOSTIC) return 'lab';
  if (type === ProviderCategory.HOSPITAL) return 'hospital';
  return 'provider';
}

function partnersById(partners: LedgerPartner[]) {
  return new Map(partners.map((p) => [p._id.toString(), p]));
}

export function financeOverview(
  payments: LedgerPayment[],
  partners: LedgerPartner[],
  defaultFeePercent: number,
) {
  const byId = partnersById(partners);
  let gross = 0;
  let kept = 0;
  let fees = 0;
  let doctorPayouts = 0;
  let labPayouts = 0;
  let refunds = 0;
  let refundedCount = 0;
  let pendingAmount = 0;
  let taken = 0;
  const pendingPartners = new Set<string>();

  for (const t of payments) {
    if (!isTaken(t.status)) continue;
    taken++;
    const partner = byId.get(t.providerId?.toString() ?? '');
    const s = splitPayment(t, partner?.platformFeePercent ?? defaultFeePercent);
    gross += t.amount ?? 0;
    kept += s.kept;
    fees += s.fee;
    refunds += refunded(t);
    if (t.status !== TransactionStatus.SUCCESSFUL) refundedCount++;
    if (recipientType(partner?.type) === 'lab') labPayouts += s.payout;
    else doctorPayouts += s.payout;
    if (isCollected(t.status) && t.settlementStatus !== 'settled' && s.payout > 0) {
      pendingAmount += s.payout;
      pendingPartners.add(t.providerId?.toString() ?? '');
    }
  }

  return {
    defaultPlatformFeePercent: defaultFeePercent,
    paymentsCount: taken,
    totalGrossVolume: round2(gross),
    platformRevenue: round2(fees),
    doctorSettlements: round2(doctorPayouts),
    labSettlements: round2(labPayouts),
    // No advertising income is recorded anywhere in AYUVA.
    advertisingRevenue: 0,
    netPlatformMarginPercent: kept > 0 ? Math.round((fees / kept) * 1000) / 10 : 0,
    pendingSettlementsCount: pendingPartners.size,
    pendingSettlementsAmount: round2(pendingAmount),
    refundsTotalAmount: round2(refunds),
    refundRatePercent: taken > 0 ? Math.round((refundedCount / taken) * 1000) / 10 : 0,
  };
}

export interface SettlementRow {
  id: string;
  providerId: string;
  recipientType: 'hospital' | 'lab' | 'provider';
  recipientName: string;
  period: string;
  grossAmount: number;
  platformFeePercent: number;
  platformFee: number;
  netPayout: number;
  status: 'pending' | 'settled';
  settledAt?: string;
  bankAccountMasked: string;
  bookingCount: number;
}

/**
 * One row per partner for the money still to pay out, and one for what was
 * already paid out: the payout queue on the Finance page.
 */
export function settlementRows(
  payments: LedgerPayment[],
  partners: LedgerPartner[],
  defaultFeePercent: number,
): SettlementRow[] {
  const byId = partnersById(partners);
  const groups = new Map<
    string,
    { row: SettlementRow; from: number; to: number; settledAt: number }
  >();

  for (const t of payments) {
    if (!isCollected(t.status)) continue;
    const providerId = t.providerId?.toString() ?? '';
    const partner = byId.get(providerId);
    const feePercent = partner?.platformFeePercent ?? defaultFeePercent;
    const s = splitPayment(t, feePercent);
    const status = t.settlementStatus === 'settled' ? 'settled' : 'pending';
    const id = `${providerId}:${status}`;
    const when = (t.paidAt ?? t.createdAt ?? new Date(0)).getTime();
    let g = groups.get(id);
    if (!g) {
      g = {
        row: {
          id,
          providerId,
          recipientType: recipientType(partner?.type),
          recipientName: partner?.name ?? 'Unknown partner',
          period: '',
          grossAmount: 0,
          platformFeePercent: feePercent,
          platformFee: 0,
          netPayout: 0,
          status,
          bankAccountMasked: '',
          bookingCount: 0,
        },
        from: when,
        to: when,
        settledAt: 0,
      };
      groups.set(id, g);
    }
    g.row.grossAmount += s.kept;
    g.row.platformFee += s.fee;
    g.row.netPayout += s.payout;
    g.row.bookingCount++;
    g.from = Math.min(g.from, when);
    g.to = Math.max(g.to, when);
    if (t.settledAt) g.settledAt = Math.max(g.settledAt, t.settledAt.getTime());
  }

  return [...groups.values()]
    .map(({ row, from, to, settledAt }) => {
      const a = dateFmt.format(new Date(from));
      const b = dateFmt.format(new Date(to));
      return {
        ...row,
        period: a === b ? a : `${a} – ${b}`,
        grossAmount: round2(row.grossAmount),
        platformFee: round2(row.platformFee),
        netPayout: round2(row.netPayout),
        ...(settledAt > 0 && { settledAt: new Date(settledAt).toISOString() }),
      };
    })
    .sort(
      (x, y) =>
        (x.status === 'pending' ? 0 : 1) - (y.status === 'pending' ? 0 : 1) ||
        y.netPayout - x.netPayout,
    );
}
