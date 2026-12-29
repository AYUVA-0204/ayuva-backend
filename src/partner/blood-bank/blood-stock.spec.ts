import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Types } from 'mongoose';
import { BloodStockService } from './blood-stock.service';
import type { TtiResult } from './blood-rules';
import { ReceiveBagDto, ReleaseDonationDto } from './dto/blood-bank.dto';

const DAY = 86_400_000;
const id = () => new Types.ObjectId();
const actor = {
  provider: { _id: id(), id: 'p1' },
  member: { _id: id(), fullName: 'Tech A' },
  userId: 'u1',
} as never;
const ymd = (inDays: number) =>
  new Date(Date.now() + inDays * DAY).toISOString().slice(0, 10);

type Row = Record<string, unknown> & { _id: Types.ObjectId };
const run = <T>(value: T) => {
  const q = {
    select: () => q,
    lean: () => q,
    sort: () => q,
    limit: () => q,
    exec: () => Promise.resolve(value),
    then: (ok: (v: T) => unknown, no?: (e: unknown) => unknown) =>
      Promise.resolve(value).then(ok, no),
  };
  return q;
};

/** The service over plain arrays: enough of Mongoose for these two flows. */
function bank(
  o: {
    tests?: TtiResult[];
    collectedDaysAgo?: number;
    component?: string;
    taken?: string;
  } = {},
) {
  const donation: Row = {
    _id: id(),
    donationNo: 'DN-1',
    bagNo: 'BB-409',
    group: 'O+',
    status: 'quarantine',
    collectedAt: new Date(Date.now() - (o.collectedDaysAgo ?? 1) * DAY),
    tests: Object.fromEntries(
      ['hiv', 'hbsag', 'hcv', 'malaria', 'syphilis'].map((t, i) => [
        t,
        { result: o.tests?.[i] ?? 'non_reactive' },
      ]),
    ),
  };
  const fridge = { _id: id(), name: 'Blood Fridge 1', kind: 'fridge' };
  const units: Row[] = [
    {
      _id: id(),
      donationId: donation._id,
      bagNo: 'BB-409',
      component: o.component ?? 'whole_blood',
      status: 'quarantine',
      expiresAt: new Date(Date.now() + 30 * DAY),
      history: [],
    },
  ];
  const donations: Row[] = [donation];
  const matches = (u: Row, f: Record<string, unknown>) =>
    Object.entries(f).every(([k, v]) =>
      k === 'providerId' || typeof v === 'object'
        ? k === 'donationId'
          ? (v as Types.ObjectId).equals(u.donationId as Types.ObjectId)
          : k === '_id'
            ? '$ne' in (v as object)
              ? u._id !== (v as { $ne: unknown }).$ne
              : u._id.equals(v as Types.ObjectId)
            : true
        : u[k] === v,
    );
  const service = new BloodStockService(
    { findOne: () => run({ expiryAlertDays: 5 }) } as never,
    {
      find: () => run(donations.filter((d) => 'supplierName' in d)),
      findOne: () => run(donations.at(-1)),
      countDocuments: () => Promise.resolve(0),
      create: (d: object) => {
        const row = { ...d, _id: id(), id: 'd2' };
        donations.push(row);
        return Promise.resolve(row);
      },
      findOneAndUpdate: () => {
        donation.status = 'released';
        return run(donation);
      },
    } as never,
    {
      findOne: (f: Record<string, unknown>) =>
        run(units.find((u) => matches(u, f)) ?? null),
      exists: (f: { bagNo: string }) => Promise.resolve(f.bagNo === o.taken),
      find: (f: Record<string, unknown>) =>
        run(units.filter((u) => matches(u, f))),
      create: (d: object) => Promise.resolve(units.push({ ...d, _id: id() })),
      insertMany: (rows: object[]) =>
        Promise.resolve(units.push(...rows.map((r) => ({ ...r, _id: id() })))),
      updateOne: (
        f: Record<string, unknown>,
        c: { $set: Record<string, unknown> },
      ) => {
        const u = units.find((x) => matches(x, f));
        if (u) Object.assign(u, c.$set);
        return Promise.resolve({ modifiedCount: u ? 1 : 0 });
      },
      updateMany: (
        f: Record<string, unknown>,
        c: { $set: Record<string, unknown> },
      ) => {
        units
          .filter((u) => matches(u, f))
          .forEach((u) => Object.assign(u, c.$set));
        return run(null);
      },
    } as never,
    {
      find: () => run([fridge]),
      findOne: (f: { _id: string }) =>
        run(f._id === fridge._id.toString() ? fridge : null),
    } as never,
    { publish: () => undefined } as never,
    { record: () => Promise.resolve() } as never,
  );
  return { service, units, donations, fridge };
}

const bag = (o: Partial<ReceiveBagDto> = {}): ReceiveBagDto => ({
  bagNo: '#rc 1187',
  supplierName: 'Red Cross Blood Centre',
  group: 'B+',
  component: 'prbc',
  expiryDate: ymd(20),
  screened: true,
  ...o,
});

describe('a screened bag from another blood bank', () => {
  it('goes straight to usable stock, saying where it was tested', async () => {
    const { service, units, donations, fridge } = bank();
    await service.receiveBag(
      actor,
      bag({ storageId: fridge._id.toString(), slot: 'Shelf 2' }),
    );
    expect(units.at(-1)).toMatchObject({
      bagNo: 'RC1187',
      status: 'available',
      component: 'prbc',
      storageId: fridge._id,
      slot: 'Shelf 2',
    });
    expect(donations.at(-1)).toMatchObject({
      source: 'blood_centre',
      status: 'released',
      screenedBySupplier: true,
      releasedByName: 'Tech A',
    });
    // Nobody here did the tests, so none is written down as done.
    expect(donations.at(-1)).not.toHaveProperty('tests');
  });

  it('is listed with the blood bank it came from', async () => {
    const { service } = bank();
    await service.receiveBag(actor, bag());
    const listed = await service.units(actor, {});
    expect(listed.map((u) => [u.bagNo, u.supplierName])).toEqual([
      ['BB-409', null],
      ['RC1187', 'Red Cross Blood Centre'],
    ]);
  });

  it.each([
    ['an expired bag', { expiryDate: ymd(-2) }, /already expired/],
    [
      'an expiry longer than the component keeps',
      { component: 'platelets', expiryDate: ymd(9) },
      /at most 5 days/,
    ],
    ['the wrong kind of storage', { component: 'ffp' }, /isn't kept in/],
  ])('refuses %s', async (_what, o, message) => {
    const { service, fridge, units } = bank();
    await expect(
      service.receiveBag(
        actor,
        bag({ storageId: fridge._id.toString(), ...(o as object) }),
      ),
    ).rejects.toThrow(message);
    expect(units).toHaveLength(1);
  });

  it('says how to add a second component with the same number', async () => {
    const { service } = bank({ taken: 'RC1187' });
    await expect(
      service.receiveBag(actor, bag({ component: 'ffp' })),
    ).rejects.toThrow('RC1187-FFP');
  });

  it("isn't accepted until the supplier's results were checked", () => {
    const dto = plainToInstance(ReceiveBagDto, bag({ screened: false }));
    expect(validateSync(dto).map((e) => e.property)).toEqual(['screened']);
  });
});

describe('splitting cleared whole blood', () => {
  it('makes one bag of each component, each with its own shelf life', async () => {
    const { service, units } = bank();
    await service.split(actor, id().toString(), ['prbc', 'platelets', 'ffp']);
    const [whole, ...made] = units;
    expect(whole.status).toBe('separated');
    expect(made.map((u) => [u.bagNo, u.status])).toEqual([
      ['BB-409-RBC', 'available'],
      ['BB-409-PLT', 'available'],
      ['BB-409-FFP', 'available'],
    ]);
    const days = made.map((u) =>
      Math.floor(
        ((u.expiresAt as Date).getTime() - (u.collectedAt as Date).getTime()) /
          DAY,
      ),
    );
    expect(days).toEqual([42, 5, 365]);
  });

  it('refuses it while a test is open or reactive', async () => {
    for (const last of ['pending', 'reactive'] as const) {
      const { service, units } = bank({
        tests: [
          'non_reactive',
          'non_reactive',
          'non_reactive',
          'non_reactive',
          last,
        ],
      });
      await expect(
        service.split(actor, id().toString(), ['prbc']),
      ).rejects.toThrow(/Syphilis/);
      expect(units).toHaveLength(1);
    }
  });

  it('refuses platelets once their five days are over', async () => {
    const { service, units } = bank({ collectedDaysAgo: 8 });
    await expect(
      service.split(actor, id().toString(), ['prbc', 'platelets']),
    ).rejects.toThrow(/Platelets keeps for 5 days/);
    expect(units[0].status).toBe('quarantine');
  });

  it('refuses a donation that was already logged as components', async () => {
    const { service } = bank({ component: 'prbc' });
    await expect(
      service.split(actor, id().toString(), ['ffp']),
    ).rejects.toThrow(/Only whole blood/);
  });

  it('takes only components, each once', () => {
    const bad = (splitInto: unknown) =>
      validateSync(plainToInstance(ReleaseDonationDto, { splitInto })).length;
    expect(bad(undefined)).toBe(0);
    expect(bad(['prbc', 'ffp'])).toBe(0);
    expect(bad([])).toBe(1);
    expect(bad(['whole_blood'])).toBe(1);
    expect(bad(['prbc', 'prbc'])).toBe(1);
  });
});
