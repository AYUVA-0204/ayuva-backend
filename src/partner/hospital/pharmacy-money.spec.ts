import { saleMoney } from './pharmacy-money';

describe('saleMoney', () => {
  it('takes GST out of the MRP instead of adding it', () => {
    expect(saleMoney(112, 12)).toEqual({ total: 112, tax: 12, amount: 100 });
    expect(saleMoney(50)).toEqual({ total: 50, tax: 0, amount: 50 });
  });

  it('always adds back up to what the patient pays', () => {
    for (const [gross, pct] of [
      [99.99, 5],
      [13.37, 12],
      [0.1, 18],
    ]) {
      const m = saleMoney(gross, pct);
      expect(Math.round((m.amount + m.tax) * 100)).toBe(
        Math.round(m.total * 100),
      );
    }
  });
});
