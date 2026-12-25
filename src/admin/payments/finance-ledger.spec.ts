import { Types } from 'mongoose';
import { TransactionStatus } from '../../core/payments/schemas/transaction.schema';
import { ProviderCategory } from '../../core/providers/schemas/provider.schema';
import { financeOverview, settlementRows } from './finance-ledger';

const hospital = { _id: new Types.ObjectId(), name: 'City Care', type: ProviderCategory.HOSPITAL };
const lab = {
  _id: new Types.ObjectId(),
  name: 'Path Point',
  type: ProviderCategory.DIAGNOSTIC,
  platformFeePercent: 10,
};

const pay = (
  provider: { _id: Types.ObjectId },
  amount: number,
  extra: Partial<{
    status: TransactionStatus;
    refundAmount: number;
    settlementStatus: string;
    paidAt: Date;
    settledAt: Date;
  }> = {},
) => ({
  _id: new Types.ObjectId(),
  providerId: provider._id,
  amount,
  status: TransactionStatus.SUCCESSFUL,
  settlementStatus: 'unsettled',
  paidAt: new Date('2026-12-10T06:00:00Z'),
  ...extra,
});

describe('finance ledger', () => {
  it('is all zero with no payments, rather than sample figures', () => {
    expect(financeOverview([], [], 15)).toEqual({
      defaultPlatformFeePercent: 15,
      paymentsCount: 0,
      totalGrossVolume: 0,
      platformRevenue: 0,
      doctorSettlements: 0,
      labSettlements: 0,
      advertisingRevenue: 0,
      netPlatformMarginPercent: 0,
      pendingSettlementsCount: 0,
      pendingSettlementsAmount: 0,
      refundsTotalAmount: 0,
      refundRatePercent: 0,
    });
    expect(settlementRows([], [], 15)).toEqual([]);
  });

  it('works out fees, payouts and refunds from the payments', () => {
    const payments = [
      pay(hospital, 1000), // 15% default fee: 150, payout 850, pending
      pay(hospital, 400, { status: TransactionStatus.PARTIALLY_REFUNDED, refundAmount: 100 }), // kept 300
      pay(lab, 500, { settlementStatus: 'settled' }), // 10% fee: 50, payout 450, settled
      pay(lab, 200, { status: TransactionStatus.REFUNDED, refundAmount: 200 }),
      pay(hospital, 999, { status: TransactionStatus.FAILED }),
    ];
    const o = financeOverview(payments, [hospital, lab], 15);
    expect(o.totalGrossVolume).toBe(2100);
    expect(o.platformRevenue).toBe(150 + 45 + 50);
    expect(o.doctorSettlements).toBe(850 + 255);
    expect(o.labSettlements).toBe(450);
    expect(o.pendingSettlementsCount).toBe(1);
    expect(o.pendingSettlementsAmount).toBe(1105);
    expect(o.refundsTotalAmount).toBe(300);
    expect(o.refundRatePercent).toBe(50);
    expect(o.netPlatformMarginPercent).toBe(13.6); // 245 of 1800 kept
  });

  it('lists one payout row per partner and state, pending first', () => {
    const rows = settlementRows(
      [
        pay(lab, 500, {
          settlementStatus: 'settled',
          settledAt: new Date('2026-12-12T10:00:00Z'),
        }),
        pay(hospital, 1000, { paidAt: new Date('2026-12-01T06:00:00Z') }),
        pay(hospital, 400, { status: TransactionStatus.PARTIALLY_REFUNDED, refundAmount: 100 }),
        pay(lab, 200, { status: TransactionStatus.REFUNDED, refundAmount: 200 }),
      ],
      [hospital, lab],
      15,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: `${hospital._id}:pending`,
      recipientName: 'City Care',
      recipientType: 'hospital',
      grossAmount: 1300,
      platformFeePercent: 15,
      platformFee: 195,
      netPayout: 1105,
      status: 'pending',
      bookingCount: 2,
      period: '1 Dec 2026 – 10 Dec 2026',
    });
    expect(rows[1]).toMatchObject({
      id: `${lab._id}:settled`,
      recipientType: 'lab',
      netPayout: 450,
      status: 'settled',
      settledAt: '2026-12-12T10:00:00.000Z',
    });
  });
});
