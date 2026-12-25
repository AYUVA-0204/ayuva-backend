import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { BloodTransfusionService } from './blood-transfusion.service';

const id = () => new Types.ObjectId();
const HOUR = 3_600_000;
const actor = {
  provider: { _id: id(), id: 'p1' },
  member: { _id: id(), fullName: 'Nurse A' },
  userId: 'u1',
};
const VITALS = { hr: 80, systolic: 120, diastolic: 78, tempC: 36.8 };

/** A B+ ward patient, and one bag as the blood bank left it. */
function ward(o: {
  bagGroup?: string;
  status?: string;
  expired?: boolean;
  forAnother?: boolean;
  tested?: string | null;
}) {
  const admissionId = id();
  const request = {
    _id: id(),
    requestNo: 'BR-261225-0001',
    admissionId: o.forAnother ? id() : admissionId,
    testedGroup: o.tested === null ? undefined : (o.tested ?? 'B+'),
    bags: [] as unknown[],
  };
  const unit = {
    _id: id(),
    bagNo: 'BB-409',
    component: 'prbc',
    group: o.bagGroup ?? 'B+',
    status: o.status ?? 'issued',
    requestId: request._id,
    expiresAt: new Date(Date.now() + (o.expired ? -HOUR : 240 * HOUR)),
  };
  request.bags.push({ unitId: unit._id, status: 'issued', crossMatched: true });
  const created: Record<string, unknown>[] = [];
  const calls = { mismatch: 0, moved: [] as string[], billed: [] as unknown[] };
  const found = (doc: unknown) => ({
    findOne: () => ({ exec: async () => doc }),
  });
  const service = new BloodTransfusionService(
    {
      create: async (d: Record<string, unknown>) => {
        const t = {
          ...d,
          id: 't1',
          billed: [],
          set(x: object) {
            Object.assign(t, x);
          },
          save: async () => undefined,
        };
        created.push(t);
        return t;
      },
    } as never,
    found({
      _id: admissionId,
      admissionNo: 'ADM-1',
      patientName: 'Patient B',
      wardName: 'Ward 1',
      bedLabel: 'B2',
      status: 'admitted',
    }) as never,
    found(null) as never,
    {
      findBag: async (_p: unknown, code: string) =>
        code === unit.bagNo ? unit : null,
      moveStatus: async (_u: unknown, from: string, to: string) => {
        calls.moved.push(`${from}>${to}`);
        return unit;
      },
      settings: async () => ({ crossMatchFee: 500 }),
      priceOf: () => 1500,
    } as never,
    {
      byId: async () => request,
      lastTested: async () => (o.forAnother ? { testedGroup: 'B+' } : null),
      mismatch: async () => {
        calls.mismatch += 1;
      },
      setBag: async () => request,
      settle: async () => undefined,
    } as never,
    {
      addBloodLines: async (...a: unknown[]) => {
        calls.billed.push(a[3]);
      },
    } as never,
    { recordVitals: async () => undefined } as never,
    {} as never,
    { publish: () => undefined } as never,
    { record: async () => undefined } as never,
  );
  const dto = { bagNo: '#bb-409', admissionId: admissionId.toString() };
  return {
    calls,
    created,
    check: (bagNo = dto.bagNo) =>
      service.check(actor as never, { ...dto, bagNo }),
    start: (vitals: object = VITALS) =>
      service.start(actor as never, {
        ...dto,
        identityChecked: true,
        vitals,
      }),
  };
}

describe('bedside blood check', () => {
  it('passes the right bag, however its barcode was typed', async () => {
    const c = await ward({}).check();
    expect(c).toMatchObject({
      ok: true,
      problems: [],
      bagGroup: 'B+',
      patientGroup: 'B+',
    });
  });

  it.each([
    ['another group', { bagGroup: 'A+' }, /can't be given to a B\+ patient/],
    ["another patient's bag", { forAnother: true }, /another patient/],
  ])('hard-stops %s and records it', async (_n, setup, why) => {
    const w = ward(setup);
    const c = await w.check();
    expect(c.ok).toBe(false);
    expect(c.problems.join()).toMatch(why);
    expect(w.calls.mismatch).toBe(1);
    await expect(w.start()).rejects.toThrow(ConflictException);
    expect(w.calls.moved).toEqual([]);
    expect(w.created).toEqual([]);
  });

  it.each([
    ['expired', { expired: true }, /expired/],
    ['not issued yet', { status: 'reserved' }, /hasn't issued/],
    ['already used', { status: 'transfused' }, /already transfused/],
    ['an untested patient', { tested: null }, /hasn't tested/],
  ])('refuses: %s', async (_n, setup, why) => {
    const w = ward(setup);
    expect((await w.check()).problems.join()).toMatch(why);
    await expect(w.start()).rejects.toThrow(/Stop/);
    expect(w.calls.moved).toEqual([]);
  });

  it('refuses an unknown barcode', async () => {
    expect((await ward({}).check('BB-999')).problems).toEqual([
      'No bag is labelled BB-999',
    ]);
  });

  it('needs a full set of vitals before the bag is touched', async () => {
    const w = ward({});
    await expect(w.start({ hr: 80 })).rejects.toThrow(/blood pressure/);
    expect(w.calls.moved).toEqual([]);
  });

  it('starts, takes the bag and bills the cross-match and the component', async () => {
    const w = ward({});
    const t = await w.start();
    expect(w.calls.moved).toEqual(['issued>transfusing']);
    expect(t.billed).toEqual([
      { name: 'Cross-match', amount: 500 },
      { name: 'Packed RBC B+', amount: 1500 },
    ]);
    expect(t.vitals[0]).toMatchObject({ phase: 'before', hr: 80 });
  });
});
