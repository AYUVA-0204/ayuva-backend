import { Types } from 'mongoose';
import { monthWindow, PartnerLabB2BService } from './partner-lab-b2b.service';

const order = (o: Partial<Record<string, unknown>>) => ({
  id: new Types.ObjectId().toString(),
  orderNo: 'LAB-1',
  createdAt: new Date('2026-12-05T06:00:00Z'),
  patientName: 'Ramesh Kumar',
  items: [
    { name: 'HbA1c', price: 600 },
    { name: 'Lipid profile', price: 900 },
  ],
  subtotal: 1500,
  discountAmount: 225,
  gstAmount: 0,
  total: 1275,
  payment: { status: 'unpaid' },
  status: 'delivered',
  ...o,
});

function setup(kind: string) {
  const account = {
    id: 'a1',
    _id: new Types.ObjectId(),
    name: 'Acme Corp',
    kind,
    contactName: '',
    phone: '',
    email: '',
    gstin: '',
    discountPct: 15,
    active: true,
    notes: '',
  };
  const service = new PartnerLabB2BService(
    { findOne: () => ({ exec: () => Promise.resolve(account) }) } as never,
    {
      find: () => ({
        sort: () => ({
          limit: () => ({
            exec: () =>
              Promise.resolve([
                order({}),
                order({
                  payment: { status: 'paid' },
                  total: 850,
                  subtotal: 1000,
                  discountAmount: 150,
                }),
              ]),
          }),
        }),
      }),
    } as never,
    null as never,
  );
  const actor = { provider: { _id: new Types.ObjectId() } } as never;
  return { service, actor };
}

describe('B2B statements', () => {
  it('totals the month and shows what is still due', async () => {
    const { service, actor } = setup('clinic');
    const s = await service.statement(
      actor,
      '64b000000000000000000002',
      '2026-12',
    );
    expect(s.totals).toEqual({
      orders: 2,
      gross: 2500,
      discount: 375,
      gst: 0,
      net: 2125,
      unpaid: 1275,
    });
    expect(s.orders[0]?.tests).toEqual(['HbA1c', 'Lipid profile']);
  });

  it('shows an employer how many tests, not which ones', async () => {
    const { service, actor } = setup('corporate');
    const s = await service.statement(
      actor,
      '64b000000000000000000002',
      '2026-12',
    );
    expect(s.orders[0]?.tests).toEqual(['2 tests']);
    expect(JSON.stringify(s)).not.toContain('HbA1c');
  });

  it('uses Indian-time month boundaries, across the year end', () => {
    const { from, to } = monthWindow('2026-12');
    expect(from.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(to.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});
