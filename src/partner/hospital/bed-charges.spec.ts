import { model, Schema } from 'mongoose';
import { bedCharges, type StayBed } from './bed-charges';
import { AdmissionStayBedSchema } from './schemas/admission.schema';

const at = (iso: string) => new Date(iso);
const bed = (
  from: string,
  dailyRate: number,
  over: Partial<StayBed> = {},
): StayBed => ({
  from: at(from),
  wardName: 'General',
  bedLabel: 'G-1',
  dailyRate,
  taxPct: 0,
  ...over,
});

describe('bedCharges', () => {
  it('reads beds saved on an admission, not just plain objects', () => {
    const Stay = model(
      'BedChargeSpecStay',
      new Schema<{ stay: StayBed[] }>({ stay: [AdmissionStayBedSchema] }),
    );
    const doc = new Stay({ stay: [bed('2026-12-01T10:00:00Z', 2000)] });
    const [c] = bedCharges(doc.stay, at('2026-12-02T10:00:00Z'));
    expect(c).toMatchObject({ wardName: 'General', days: 1, amount: 2000 });
  });

  it('charges whole and part days at the ward rate', () => {
    const [c] = bedCharges(
      [bed('2026-12-01T10:00:00Z', 2000)],
      at('2026-12-03T22:00:00Z'),
    );
    expect(c.days).toBe(2.5);
    expect(c.amount).toBe(5000);
  });

  it('switches rate at the minute of the transfer', () => {
    const lines = bedCharges(
      [
        bed('2026-12-01T00:00:00Z', 8000, {
          wardName: 'ICU',
          bedLabel: 'ICU-1',
        }),
        bed('2026-12-02T12:00:00Z', 2000),
      ],
      at('2026-12-03T12:00:00Z'),
    );
    expect(lines.map((l) => [l.wardName, l.days, l.amount])).toEqual([
      ['ICU', 1.5, 12000],
      ['General', 1, 2000],
    ]);
  });

  it('never charges less than one day for a stay', () => {
    const [c] = bedCharges(
      [bed('2026-12-01T10:00:00Z', 1500)],
      at('2026-12-01T14:00:00Z'),
    );
    expect(c.days).toBe(1);
    expect(c.amount).toBe(1500);
  });

  it('adds GST and leaves out beds with no rate', () => {
    const lines = bedCharges(
      [
        bed('2026-12-01T00:00:00Z', 0),
        bed('2026-12-02T00:00:00Z', 6000, { taxPct: 5 }),
      ],
      at('2026-12-03T00:00:00Z'),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ amount: 6000, tax: 300, total: 6300 });
  });

  it('has nothing to charge for a stay from before beds had rates', () => {
    expect(bedCharges([], at('2026-12-03T00:00:00Z'))).toEqual([]);
  });
});
