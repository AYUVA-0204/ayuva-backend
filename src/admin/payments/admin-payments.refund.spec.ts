import { Types } from 'mongoose';
import { TransactionStatus } from '../../core/payments/schemas/transaction.schema';
import { AdminPaymentsService } from './admin-payments.service';

/** One stored payment, updated the way MongoDB would: only when the filter still matches. */
function serviceWith(tx: Record<string, any>) {
  const doc: Record<string, any> = {
    _id: new Types.ObjectId(),
    patientId: new Types.ObjectId(),
    providerId: new Types.ObjectId(),
    currency: 'INR',
    ...tx,
  };
  const model = {
    findById: () => ({ exec: () => Promise.resolve({ ...doc }) }),
    findOneAndUpdate: (filter: any, update: any) => ({
      exec: () => {
        if (
          filter.status !== doc.status ||
          filter.refundAmount !== (doc.refundAmount ?? null)
        )
          return Promise.resolve(null);
        Object.assign(doc, update.$set);
        return Promise.resolve({ ...doc });
      },
    }),
  };
  return {
    svc: new AdminPaymentsService(
      model as any,
      {} as any,
      {} as any,
      // Recorded by hand: nothing goes through a gateway.
      { newRefund: () => null } as any,
    ),
    doc,
    id: doc._id.toString() as string,
  };
}

describe('refunding a payment', () => {
  it('gives back the whole payment when no amount is given', async () => {
    const { svc, id } = serviceWith({
      amount: 500,
      status: TransactionStatus.SUCCESSFUL,
    });
    const r = await svc.refund(id, { reason: 'Clinic closed' });
    expect(r).toMatchObject({
      status: 'REFUNDED',
      refundAmount: 500,
      refundReason: 'Clinic closed',
    });
  });

  it('adds part refunds up, and never past what was paid', async () => {
    const { svc, id } = serviceWith({
      amount: 500,
      status: TransactionStatus.SUCCESSFUL,
    });
    expect(await svc.refund(id, { amount: 200 })).toMatchObject({
      status: 'PARTIALLY_REFUNDED',
      refundAmount: 200,
    });
    await expect(svc.refund(id, { amount: 301 })).rejects.toThrow(
      'Up to 300 INR',
    );
    expect(await svc.refund(id, {})).toMatchObject({
      status: 'REFUNDED',
      refundAmount: 500,
    });
    await expect(svc.refund(id, {})).rejects.toThrow(
      'already been refunded in full',
    );
  });

  it.each([TransactionStatus.PENDING, TransactionStatus.FAILED])(
    'refuses a %s payment',
    async (status) => {
      const { svc, id } = serviceWith({ amount: 500, status });
      await expect(svc.refund(id, {})).rejects.toThrow(
        'Only a payment that went through',
      );
    },
  );

  it('refuses nothing and less than nothing', async () => {
    const { svc, id } = serviceWith({
      amount: 500,
      status: TransactionStatus.SUCCESSFUL,
    });
    await expect(svc.refund(id, { amount: 0 })).rejects.toThrow('Up to 500');
    await expect(svc.refund(id, { amount: -5 })).rejects.toThrow('Up to 500');
  });

  it('refunds once when clicked twice', async () => {
    const { svc, doc, id } = serviceWith({
      amount: 500,
      status: TransactionStatus.SUCCESSFUL,
    });
    const both = await Promise.allSettled([
      svc.refund(id, {}),
      svc.refund(id, {}),
    ]);
    expect(both.map((b) => b.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(doc.refundAmount).toBe(500);
  });
});
