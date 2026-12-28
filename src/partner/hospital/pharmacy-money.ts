const round2 = (n: number) => Math.round(n * 100) / 100;

/** MRP already includes GST, so the tax is the part inside the price, not on top of it. */
export function saleMoney(gross: number, taxPct = 0) {
  const total = round2(gross);
  const tax = round2((total * taxPct) / (100 + taxPct));
  return { total, tax, amount: round2(total - tax) };
}
