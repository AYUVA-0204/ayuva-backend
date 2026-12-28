/**
 * Bed charges for a stay. Each bed is charged at its ward's daily rate from
 * the moment the patient took it (admission or transfer) until they left it,
 * so a transfer changes the rate from that minute. The rate is fixed when the
 * patient takes the bed: later changes to the ward's rate don't alter a running
 * stay. A stay is never charged for less than one day.
 */

const DAY = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface StayBed {
  from: Date;
  wardName: string;
  bedLabel: string;
  dailyRate: number;
  taxPct: number;
}

export interface BedCharge {
  wardName: string;
  bedLabel: string;
  from: Date;
  to: Date;
  days: number;
  dailyRate: number;
  taxPct: number;
  amount: number;
  tax: number;
  total: number;
}

export function bedCharges(stay: StayBed[], end: Date): BedCharge[] {
  // Fields are read one by one: these can be Mongoose subdocuments, which a spread would empty.
  const spans = stay.map((s, i) => {
    const to = stay[i + 1]?.from ?? end;
    return {
      from: s.from,
      wardName: s.wardName,
      bedLabel: s.bedLabel,
      dailyRate: s.dailyRate,
      taxPct: s.taxPct,
      to,
      days: Math.max(0, to.getTime() - s.from.getTime()) / DAY,
    };
  });
  const whole = spans.reduce((n, s) => n + s.days, 0);
  const last = spans.at(-1);
  if (last && whole < 1) last.days += 1 - whole;
  return spans
    .map((s) => {
      const days = round2(s.days);
      const amount = round2(days * s.dailyRate);
      const tax = round2((amount * s.taxPct) / 100);
      return {
        wardName: s.wardName,
        bedLabel: s.bedLabel,
        from: s.from,
        to: s.to,
        days,
        dailyRate: s.dailyRate,
        taxPct: s.taxPct,
        amount,
        tax,
        total: round2(amount + tax),
      };
    })
    .filter((c) => c.amount > 0);
}
