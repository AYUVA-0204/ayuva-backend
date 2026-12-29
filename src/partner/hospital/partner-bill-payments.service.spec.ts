import { BadRequestException, ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PartnerBillPaymentsService } from './partner-bill-payments.service';
import { DeskPaymentMethod } from './schemas/bill-payment.schema';

const PATIENT = new Types.ObjectId();
const ACTOR = {
  userId: new Types.ObjectId().toString(),
  provider: { _id: new Types.ObjectId(), id: 'p1' },
  member: { fullName: 'Desk' },
};
const CARE_PAY = DeskPaymentMethod.AYUVA_CARE_PAY;

/** The service over one patient's wallet, and one stored receipt for refunds. */
function build(opts: { wallet?: number; saveFails?: boolean } = {}) {
  const wallet = { balance: opts.wallet ?? 0 };
  const userModel = {
    updateOne: jest.fn(
      (
        q: { medicalWalletBalance?: { $gte: number } },
        u: { $inc: { medicalWalletBalance: number } },
      ) => {
        const enough = wallet.balance >= (q.medicalWalletBalance?.$gte ?? 0);
        if (enough) wallet.balance += u.$inc.medicalWalletBalance;
        return {
          exec: () => Promise.resolve({ modifiedCount: enough ? 1 : 0 }),
        };
      },
    ),
  };
  const paymentModel = {
    create: jest.fn((doc: object) =>
      opts.saveFails
        ? Promise.reject(new Error('database down'))
        : Promise.resolve({ ...doc, id: 'r1', toObject: () => doc }),
    ),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn().mockResolvedValue(null),
    exists: jest.fn().mockResolvedValue(null),
    countDocuments: jest.fn().mockResolvedValue(0),
  };
  const service = new PartnerBillPaymentsService(
    paymentModel as never,
    {} as never,
    {} as never,
    {} as never,
    userModel as never,
    {} as never,
    {} as never,
    {
      assertLinked: () =>
        Promise.resolve({ _id: PATIENT, fullName: 'Asha Rao' }),
    } as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    { publish: jest.fn() } as never,
    {} as never,
    {} as never,
  );
  // Receipt numbering and the row shape have nothing to do with the money.
  Object.assign(service, {
    nextInvoiceNo: () => Promise.resolve('INV-0001'),
    newNumber: () => Promise.resolve('RCT-1'),
    row: (p: unknown) => p,
  });
  const bill = (parts: { method: DeskPaymentMethod; amount: number }[]) => ({
    patientId: PATIENT.toString(),
    parts,
  });
  return { service, wallet, userModel, paymentModel, bill };
}

describe('PartnerBillPaymentsService: AYUVA Care Pay', () => {
  it.each([
    ['on its own', [{ method: CARE_PAY, amount: 500 }]],
    [
      'as part of a split bill',
      [
        { method: DeskPaymentMethod.CASH, amount: 100 },
        { method: CARE_PAY, amount: 500 },
      ],
    ],
  ])(
    'gives no receipt until the patient has approved it, %s',
    async (_how, parts) => {
      const { service, wallet, paymentModel, bill } = build({ wallet: 5000 });
      await expect(
        service.create(ACTOR as never, bill(parts)),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(paymentModel.create).not.toHaveBeenCalled();
      expect(wallet.balance).toBe(5000);
    },
  );

  it('takes the whole approved amount from the wallet and notes it on the receipt', async () => {
    const { service, wallet, bill } = build({ wallet: 5000 });
    const receipt = await service.create(
      ACTOR as never,
      bill([{ method: CARE_PAY, amount: 500 }]),
      { walletApproved: true },
    );
    expect(wallet.balance).toBe(4500);
    expect(receipt).toMatchObject({ total: 500, walletHeld: 500 });
  });

  it.each([0, 499])(
    'gives no receipt when the wallet holds ₹%s of ₹500',
    async (balance) => {
      const { service, wallet, paymentModel, bill } = build({
        wallet: balance,
      });
      await expect(
        service.create(
          ACTOR as never,
          bill([{ method: CARE_PAY, amount: 500 }]),
          { walletApproved: true },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(paymentModel.create).not.toHaveBeenCalled();
      expect(wallet.balance).toBe(balance);
    },
  );

  it('puts the money back when the receipt can’t be saved', async () => {
    const { service, wallet, bill } = build({ wallet: 5000, saveFails: true });
    await expect(
      service.create(
        ACTOR as never,
        bill([{ method: CARE_PAY, amount: 500 }]),
        { walletApproved: true },
      ),
    ).rejects.toThrow('database down');
    expect(wallet.balance).toBe(5000);
  });

  it('leaves the wallet alone for cash', async () => {
    const { service, userModel, bill } = build({ wallet: 5000 });
    const receipt = await service.create(
      ACTOR as never,
      bill([{ method: DeskPaymentMethod.CASH, amount: 500 }]),
    );
    expect(userModel.updateOne).not.toHaveBeenCalled();
    expect(receipt).not.toHaveProperty('walletHeld');
  });
});

describe('PartnerBillPaymentsService: refunds and voids', () => {
  const ID = new Types.ObjectId().toString();
  const refund = (
    service: PartnerBillPaymentsService,
    method: DeskPaymentMethod,
    destination?: 'wallet' | 'original',
  ) =>
    service.refund(ACTOR as never, ID, {
      amount: 200,
      method,
      reason: 'Cancelled',
      destination,
    });

  it.each([
    ['the wallet is chosen', DeskPaymentMethod.CASH, 'wallet' as const],
    ['Care Pay is the method', CARE_PAY, undefined],
    ['they disagree', CARE_PAY, 'original' as const],
  ])(
    'only sends back wallet money the receipt really holds, when %s',
    async (_when, method, destination) => {
      const { service, wallet, paymentModel } = build();
      await expect(refund(service, method, destination)).rejects.toThrow(
        /Only money that came from the patient’s Medical Wallet/,
      );
      expect(wallet.balance).toBe(0);

      paymentModel.findOneAndUpdate.mockResolvedValue({ patientId: PATIENT });
      await refund(service, method, destination);
      expect(wallet.balance).toBe(200);
      const [query, update] = paymentModel.findOneAndUpdate.mock.calls[1] as [
        object,
        object,
      ];
      expect(query).toHaveProperty('walletHeld');
      expect(update).toMatchObject({
        $inc: { refunded: 200, walletHeld: -200 },
      });
    },
  );

  it('leaves the wallet alone when cash is handed back', async () => {
    const { service, wallet, paymentModel } = build();
    paymentModel.findOneAndUpdate.mockResolvedValue({ patientId: PATIENT });
    await refund(service, DeskPaymentMethod.CASH, 'original');
    expect(wallet.balance).toBe(0);
    expect(paymentModel.findOneAndUpdate.mock.calls[0][0]).not.toHaveProperty(
      'walletHeld',
    );
  });

  it('won’t void a receipt that still holds the patient’s wallet money', async () => {
    const { service, paymentModel } = build();
    const save = jest.fn();
    paymentModel.findOne.mockResolvedValue({ walletHeld: 500, save });
    await expect(
      service.void(ACTOR as never, ID, { reason: 'Wrong patient' }),
    ).rejects.toThrow(/Refund it to the wallet instead/);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('PartnerBillPaymentsService: refunds of online payments', () => {
  it('refunds once when the button is clicked twice', async () => {
    const stored = { refundAmount: undefined as number | undefined };
    const wallet = { credited: 0 };
    const tx = () => ({
      _id: new Types.ObjectId(),
      id: 't1',
      status: 'SUCCESSFUL',
      amount: 500,
      refundAmount: stored.refundAmount,
      patientId: PATIENT,
    });
    const service = new PartnerBillPaymentsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        updateOne: (
          _q: object,
          u: { $inc: { medicalWalletBalance: number } },
        ) => {
          wallet.credited += u.$inc.medicalWalletBalance;
          return { exec: () => Promise.resolve({ modifiedCount: 1 }) };
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { record: jest.fn().mockResolvedValue(undefined) } as never,
      { publish: jest.fn() } as never,
      {} as never,
      {} as never,
    );
    Object.assign(service, {
      txModel: {
        findOne: () => ({ exec: () => Promise.resolve(tx()) }),
        updateOne: (
          q: { refundAmount: number | null },
          u: { $set: { refundAmount: number } },
        ) => {
          const hit = (stored.refundAmount ?? null) === q.refundAmount;
          if (hit) stored.refundAmount = u.$set.refundAmount;
          return Promise.resolve({ modifiedCount: hit ? 1 : 0 });
        },
      },
    });
    const refund = () =>
      service.refundOnline(ACTOR as never, new Types.ObjectId().toString(), {
        amount: 200,
        method: DeskPaymentMethod.CASH,
        reason: 'Cancelled',
        destination: 'wallet',
      });
    const results = await Promise.allSettled([refund(), refund()]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(stored.refundAmount).toBe(200);
    expect(wallet.credited).toBe(200);
  });
});

describe('One patient’s bills on their profile', () => {
  const chain = (rows: unknown[]) => {
    const q: Record<string, unknown> = { exec: () => Promise.resolve(rows) };
    for (const step of ['sort', 'select', 'limit', 'lean']) q[step] = () => q;
    return { find: jest.fn(() => q) };
  };
  const stay = {
    id: 'a1',
    admissionNo: 'ADM-1',
    patientName: 'Asha Rao',
    status: 'admitted',
    admittedAt: new Date('2026-12-20T10:00:00Z'),
  };
  const receipt = {
    _id: new Types.ObjectId(),
    receiptNo: 'RCP-1',
    patientName: 'Asha Rao',
    admissionId: 'a1',
    parts: [{ method: DeskPaymentMethod.CASH, amount: 2000 }],
    total: 2000,
    receivedAt: new Date('2026-12-21T10:00:00Z'),
  };
  const online = {
    id: '6b336018ed251a52f55e1283',
    amount: 500,
    currency: 'INR',
    paymentMethod: 'upi',
    status: 'SUCCESSFUL',
    paidAt: new Date('2026-12-22T10:00:00Z'),
    createdAt: new Date('2026-12-22T09:59:00Z'),
  };
  const bills = (permissions: string[]) => {
    const receipts = chain([receipt]);
    const service = new PartnerBillPaymentsService(
      receipts as never,
      chain([stay]) as never,
      {} as never,
      {} as never,
      {} as never,
      chain([online]) as never,
      {} as never,
      {
        assertLinked: () =>
          Promise.resolve({ _id: PATIENT, fullName: 'Asha Rao' }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        balances: () =>
          Promise.resolve(
            new Map([['a1', { total: 9000, paid: 2000, balance: 7000 }]]),
          ),
      } as never,
    );
    return {
      receipts,
      result: service.forPatient({ ...ACTOR, permissions } as never, 'p'),
    };
  };

  it('lists each stay with its balance, and desk and online payments, newest first', async () => {
    const { stays, payments } = await bills(['billing.view']).result;
    expect(stays).toEqual([
      expect.objectContaining({
        admissionNo: 'ADM-1',
        balance: 7000,
        dischargedAt: null,
      }),
    ]);
    expect(payments?.map((p) => [p.source, p.amount, p.patientName])).toEqual([
      ['online', 500, 'Asha Rao'],
      ['desk', 2000, 'Asha Rao'],
    ]);
  });

  it('names the stay on a receipt without a description', async () => {
    const { payments } = await bills(['billing.view']).result;
    expect(payments?.map((p) => p.description)).toEqual([null, 'ADM-1']);
  });

  it('leaves the payments out for a role without billing access', async () => {
    const { receipts, result } = bills(['wards.view']);
    expect(await result).toMatchObject({ payments: null, stays: [{}] });
    expect(receipts.find).not.toHaveBeenCalled();
  });
});
