import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { Perm } from '../rbac/partner-permissions';
import {
  BILL_LINK_DAYS,
  billMessage,
  PartnerBillShareService,
} from './partner-bill-share.service';

const q = <T>(value: T) => {
  const chain = {
    select: () => chain,
    lean: () => chain,
    exec: () => Promise.resolve(value),
  };
  return chain;
};
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

type Row = Record<string, unknown>;

function build(over: { payment?: Row; users?: Row[]; access?: Row[] } = {}) {
  const provider = { _id: new Types.ObjectId(), id: 'p1', name: 'City Care' };
  const patientId = new Types.ObjectId();
  const paymentId = new Types.ObjectId();
  const payment = {
    _id: paymentId,
    receiptNo: 'RCP-1',
    invoiceNo: 'INV-0001',
    patientName: 'Asha',
    patientId,
    total: 1500,
    refunded: 0,
    receivedAt: new Date(),
    ...over.payment,
  };
  const users: Row[] = over.users ?? [
    {
      _id: patientId,
      email: 'asha@example.com',
      phone: '+919800000001',
      status: 'active',
    },
  ];
  const links: Row[] = [];
  const linkModel = {
    create: jest.fn((row: Row) => {
      links.push({ _id: new Types.ObjectId(), views: 0, ...row });
      return Promise.resolve(row);
    }),
    findOne: ({ tokenHash }: { tokenHash: string }) =>
      q(links.find((l) => l.tokenHash === tokenHash) ?? null),
    updateOne: jest.fn(({ _id }: Row) => {
      const l = links.find((x) => x._id === _id);
      if (l) l.views = (l.views as number) + 1;
      return q(null);
    }),
  };
  const deliverToVault = jest.fn().mockResolvedValue({ id: 'rec1' });
  const create = jest.fn().mockResolvedValue(undefined);
  const mail = { live: true, sendMail: jest.fn().mockResolvedValue(true) };
  const none = { findOne: () => q(null) };
  const service = new PartnerBillShareService(
    linkModel as never,
    {
      findOne: ({ _id, providerId }: Row) =>
        q(
          String(_id) === String(paymentId) && providerId === provider._id
            ? payment
            : null,
        ),
    } as never,
    none as never,
    none as never,
    none as never,
    none as never,
    { findById: () => q(provider) } as never,
    {
      findById: (id: unknown) =>
        q(users.find((u) => String(u._id) === String(id)) ?? null),
    } as never,
    { findOne: () => q({ phone: '+919800000009' }) } as never,
    { find: () => q(over.access ?? []) } as never,
    {
      receipt: jest.fn().mockResolvedValue({
        buffer: Buffer.from('%PDF'),
        fileName: 'Receipt INV-0001.pdf',
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    { deliverToVault } as never,
    { create } as never,
    mail as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    { get: () => 'https://app.test' } as never,
  );
  const actor = {
    userId: 'u1',
    provider,
    member: { fullName: 'Desk' },
    permissions: [Perm.BILLING_VIEW],
  };
  return {
    service,
    actor: actor as never,
    id: paymentId.toString(),
    payment,
    patientId,
    links,
    deliverToVault,
    create,
    mail,
  };
}

describe('billMessage', () => {
  it('names the facility, the number, the amount paid and the link', () => {
    const text = billMessage(
      'City Care',
      {
        label: 'Receipt',
        number: 'INV-0001',
        paid: 125000.5,
        due: 0,
        refunded: 0,
      },
      'https://app.test/b/x',
    );
    expect(text).toContain('City Care');
    expect(text).toContain('Receipt: INV-0001');
    expect(text).toContain('Amount paid: ₹1,25,000.5');
    expect(text).toContain('https://app.test/b/x');
    expect(text).not.toContain('Balance due');
  });

  it('says nothing about payment when the bill took none', () => {
    const text = billMessage(
      'City Care',
      {
        label: 'Pharmacy bill',
        number: 'D-1',
        paid: null,
        due: 0,
        refunded: 0,
      },
      'u',
    );
    expect(text).not.toContain('paid');
  });
});

describe('PartnerBillShareService links', () => {
  const tokenOf = (url: string) => url.split('/b/')[1];

  it('last seven days and open many times; only a hash is stored', async () => {
    const t = build();
    const out = await t.service.share(t.actor, 'payment', t.id);
    const token = tokenOf(out.url);
    const days = (Date.parse(out.expiresAt) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(BILL_LINK_DAYS);
    expect(JSON.stringify(t.links)).not.toContain(token);
    expect(t.links[0].tokenHash).toBe(sha(token));
    for (let i = 0; i < 3; i++)
      expect((await t.service.file(token)).buffer.toString()).toBe('%PDF');
    expect(t.links[0].views).toBe(3);
  });

  it('stop after they expire, and unknown ones never open', async () => {
    const t = build();
    const token = tokenOf(
      (await t.service.share(t.actor, 'payment', t.id)).url,
    );
    t.links[0].expiresAt = new Date(Date.now() - 1000);
    await expect(t.service.file(token)).rejects.toThrow('expired');
    await expect(t.service.open('nope')).rejects.toThrow('isn’t valid');
  });

  it('stop when the receipt is cancelled after sharing', async () => {
    const t = build();
    const token = tokenOf(
      (await t.service.share(t.actor, 'payment', t.id)).url,
    );
    (t.payment as Row).voidedAt = new Date();
    await expect(t.service.file(token)).rejects.toThrow('cancelled');
  });

  it('the page never names the patient', async () => {
    const t = build();
    const token = tokenOf(
      (await t.service.share(t.actor, 'payment', t.id)).url,
    );
    expect(JSON.stringify(await t.service.open(token))).not.toContain('Asha');
  });

  it('need the permission that prints the same paper', async () => {
    const t = build();
    for (const kind of ['pharmacy', 'lab'] as const)
      await expect(t.service.share(t.actor, kind, t.id)).rejects.toThrow(
        'Your role',
      );
  });
});

describe('PartnerBillShareService to the app and by email', () => {
  it('tells the guardian and everyone with access to a family profile', async () => {
    const guardian = new Types.ObjectId();
    const aunt = new Types.ObjectId();
    const child = new Types.ObjectId();
    const t = build({
      payment: { patientId: child },
      users: [
        {
          _id: child,
          managedBy: guardian,
          email: 'x@family.ayuva.invalid',
          status: 'active',
        },
        {
          _id: guardian,
          email: 'mum@example.com',
          phone: '+919800000002',
          status: 'active',
        },
      ],
      access: [{ userId: aunt }, { userId: guardian }],
    });
    const out = await t.service.toApp(t.actor, 'payment', t.id);
    expect(out.familyTold).toBe(2);
    expect(t.create.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      guardian.toString(),
      aunt.toString(),
    ]);
    const share = await t.service.share(t.actor, 'payment', t.id);
    expect(share).toMatchObject({
      email: 'mum@example.com',
      phone: '+919800000002',
      inApp: true,
    });
  });

  it('refuses the app for a patient registered at the desk, but offers their phone', async () => {
    const id = new Types.ObjectId();
    const t = build({
      payment: { patientId: id },
      users: [
        {
          _id: id,
          managedByProviderId: new Types.ObjectId(),
          email: 'desk-1@patients.ayuva.invalid',
          status: 'active',
        },
      ],
    });
    await expect(t.service.toApp(t.actor, 'payment', t.id)).rejects.toThrow(
      'isn’t on the AYUVA app',
    );
    expect(await t.service.share(t.actor, 'payment', t.id)).toMatchObject({
      email: null,
      phone: '+919800000009',
      inApp: false,
    });
    await expect(t.service.byEmail(t.actor, 'payment', t.id)).rejects.toThrow(
      'No email address',
    );
    expect(t.deliverToVault).not.toHaveBeenCalled();
  });

  it('says so when the email did not go', async () => {
    const t = build();
    t.mail.sendMail.mockResolvedValue(false);
    await expect(t.service.byEmail(t.actor, 'payment', t.id)).rejects.toThrow(
      'couldn’t be sent',
    );
  });
});
