import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';
import { LabPaymentDto } from '../lab/dto/lab.dto';
import { VisitPaymentDto } from '../visits/visits.dto';
import { ReturnDispenseDto } from './dto/stores.dto';
import { PartnerWalletPayService } from './partner-wallet-pay.service';
import { WalletChargeStatus } from './schemas/wallet-charge.schema';

const ACTOR = {
  userId: 'u1',
  provider: { _id: new Types.ObjectId(), id: 'p1' },
};
const ID = new Types.ObjectId().toString();

/** One stored charge, waiting for the patient's code. */
function build(create: jest.Mock) {
  const stored = {
    status: WalletChargeStatus.PENDING,
    paymentId: undefined as unknown,
  };
  const chargeModel = {
    // Each request reads its own copy, as two clicks at once would.
    findOne: () =>
      Promise.resolve({
        _id: ID,
        id: ID,
        patientId: new Types.ObjectId(),
        amount: 500,
        description: 'Scan',
        otpCode: '123456',
        otpExpiresAt: new Date(Date.now() + 60_000),
        attempts: 0,
        status: stored.status,
        save: jest.fn(),
      }),
    updateOne: (
      q: { status?: WalletChargeStatus },
      u: { $set: Partial<typeof stored> },
    ) => {
      const hit = !q.status || q.status === stored.status;
      if (hit) Object.assign(stored, u.$set);
      return Promise.resolve({ modifiedCount: hit ? 1 : 0 });
    },
  };
  const service = new PartnerWalletPayService(
    chargeModel as never,
    {} as never,
    { create } as never,
    {} as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
  );
  return {
    stored,
    confirm: () => service.confirm(ACTOR as never, ID, '123456'),
  };
}

describe('PartnerWalletPayService.confirm', () => {
  it('takes the money once when the code is confirmed twice at once', async () => {
    const paymentId = new Types.ObjectId().toString();
    const create = jest.fn().mockResolvedValue({ id: paymentId });
    const { stored, confirm } = build(create);
    const results = await Promise.allSettled([confirm(), confirm()]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(create).toHaveBeenCalledTimes(1);
    // The one caller that may record a wallet payment.
    expect(create.mock.calls[0][2]).toEqual({ walletApproved: true });
    expect(stored.status).toBe(WalletChargeStatus.VERIFIED);
    expect(String(stored.paymentId)).toBe(paymentId);
  });

  it('uses the code up when the wallet no longer covers the charge', async () => {
    const create = jest.fn().mockRejectedValue(new Error('not enough'));
    const { stored, confirm } = build(create);
    await expect(confirm()).rejects.toThrow('not enough');
    expect(stored.status).toBe(WalletChargeStatus.EXPIRED);
    await expect(confirm()).rejects.toThrow(/already settled, expired/);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('Counter payments', () => {
  const refused = async (dto: new () => object, method: string) =>
    (await validate(plainToInstance(dto, { method }))).some(
      (e) => e.property === 'method',
    );

  // Refused in the request, so no visit, test or medicine is recorded first.
  it.each([
    ['a visit', VisitPaymentDto],
    ['a lab order', LabPaymentDto],
    ['returned medicines', ReturnDispenseDto],
  ])('can’t use AYUVA Care Pay for %s', async (_what, dto) => {
    expect(await refused(dto, 'ayuva_care_pay')).toBe(true);
    expect(await refused(dto, 'upi')).toBe(false);
  });
});
