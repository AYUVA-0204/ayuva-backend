import { INestApplication } from '@nestjs/common';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createHmac } from 'node:crypto';
import { Connection, Model, Types } from 'mongoose';
import { getConnectionToken } from '@nestjs/mongoose';
import request from 'supertest';
import { AdminPaymentsService } from '../src/admin/payments/admin-payments.service';
import { ConsentGuard } from '../src/auth/guards/consent.guard';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { LiveBus } from '../src/common/live/live-bus.service';
import {
  Appointment,
  AppointmentSchema,
  AppointmentStatus,
} from '../src/core/appointments/schemas/appointment.schema';
import { OnlinePaymentsController } from '../src/core/payments/online-payments.controller';
import { OnlinePaymentsService } from '../src/core/payments/online-payments.service';
import {
  RazorpayClient,
  RazorpayError,
  RazorpayPayment,
  RazorpayRefund,
} from '../src/core/payments/razorpay.client';
import {
  Transaction,
  TransactionSchema,
} from '../src/core/payments/schemas/transaction.schema';
import {
  Provider,
  ProviderCategory,
  ProviderSchema,
} from '../src/core/providers/schemas/provider.schema';
import { AppNotificationsService } from '../src/notifications/app-notifications.service';

/**
 * The payment rules against a real MongoDB in a throwaway database, with
 * Razorpay played by a stand-in. Only the network calls are replaced: the
 * signatures are checked by the real code. Needs no Redis.
 */
const SECRET = 'test-key-secret';
const HOOK = 'test-webhook-secret';
const sign = (secret: string, body: string) =>
  createHmac('sha256', secret).update(body).digest('hex');

/** Razorpay's side: orders, payments, and refunds that honour the key. */
class FakeRazorpay extends RazorpayClient {
  n = 0;
  payments = new Map<string, RazorpayPayment>();
  refunds = new Map<string, RazorpayRefund>();
  failRefund: 'refused' | 'lost' | 'down' | null = null;

  createOrder() {
    return Promise.resolve({ id: `order_${++this.n}` });
  }
  pay(orderId: string, paise: number, status = 'captured'): RazorpayPayment {
    const p = {
      id: `pay_${++this.n}`,
      order_id: orderId,
      amount: paise,
      currency: 'INR',
      status,
      method: 'upi',
    } as RazorpayPayment;
    this.payments.set(p.id, p);
    return p;
  }
  payment(id: string) {
    return Promise.resolve(this.payments.get(id)!);
  }
  orderPayments(orderId: string) {
    return Promise.resolve(
      [...this.payments.values()].filter((p) => p.order_id === orderId),
    );
  }
  refund(paymentId: string, amount: number, key: string) {
    if (this.failRefund === 'refused')
      return Promise.reject(new RazorpayError('no balance', true));
    if (this.failRefund === 'down')
      return Promise.reject(new RazorpayError('timeout', false));
    if (!this.refunds.has(key))
      this.refunds.set(key, {
        id: `rfnd_${++this.n}`,
        payment_id: paymentId,
        amount: Math.round(amount * 100),
        status: 'pending',
        notes: { ayuvaRefund: key },
      });
    if (this.failRefund === 'lost')
      return Promise.reject(new RazorpayError('timeout', false));
    return Promise.resolve(this.refunds.get(key)!);
  }
  paymentRefunds(id: string) {
    return Promise.resolve(
      [...this.refunds.values()].filter((r) => r.payment_id === id),
    );
  }
}

describe('Online payments', () => {
  let app: INestApplication;
  let db: Connection;
  let svc: OnlinePaymentsService;
  let admin: AdminPaymentsService;
  let rzp: FakeRazorpay;
  let txs: Model<Transaction>;
  let visits: Model<Appointment>;
  let providers: Model<Provider>;
  let userId: string;
  const told = jest.fn().mockResolvedValue(undefined);
  const saved = { ...process.env };

  beforeAll(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
    process.env.RAZORPAY_KEY_SECRET = SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = HOOK;
    const host = process.env.TEST_MONGODB_HOST ?? 'mongodb://127.0.0.1:27017';
    const mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(`${host}/ayuva_test_pay_${Date.now()}`),
        MongooseModule.forFeature([
          { name: Transaction.name, schema: TransactionSchema },
          { name: Appointment.name, schema: AppointmentSchema },
          { name: Provider.name, schema: ProviderSchema },
        ]),
      ],
      controllers: [OnlinePaymentsController],
      providers: [
        OnlinePaymentsService,
        { provide: RazorpayClient, useClass: FakeRazorpay },
        { provide: AppNotificationsService, useValue: { create: told } },
        { provide: LiveBus, useValue: { publish: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (c: any) => {
          c.switchToHttp().getRequest().user = { sub: userId };
          return true;
        },
      })
      .overrideGuard(ConsentGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = mod.createNestApplication<NestExpressApplication>({ rawBody: true });
    await app.init();
    db = mod.get(getConnectionToken());
    svc = mod.get(OnlinePaymentsService);
    rzp = mod.get(RazorpayClient);
    txs = mod.get(getModelToken(Transaction.name));
    visits = mod.get(getModelToken(Appointment.name));
    providers = mod.get(getModelToken(Provider.name));
    admin = new AdminPaymentsService(
      txs as any,
      providers as any,
      {} as any,
      svc,
    );
    await txs.init();
  });

  afterAll(async () => {
    await db?.dropDatabase();
    await app?.close();
    process.env = saved;
  });

  beforeEach(() => {
    rzp.failRefund = null;
    told.mockClear();
    userId = new Types.ObjectId().toString();
  });

  async function book(over: object = {}, type = ProviderCategory.GP) {
    const provider = await providers.create({
      name: 'Dr Test',
      type,
      consultationFee: 499.5,
      videoConsultFee: 300,
    });
    return visits.create({
      patientId: new Types.ObjectId(userId),
      providerId: provider._id,
      slotId: new Types.ObjectId(),
      status: AppointmentStatus.CONFIRMED,
      ...over,
    });
  }
  const hook = (event: string, payload: object, secret = HOOK) => {
    const body = JSON.stringify({ event, payload });
    return request(app.getHttpServer())
      .post('/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', sign(secret, body))
      .send(body);
  };
  const captured = (p: RazorpayPayment) =>
    hook('payment.captured', { payment: { entity: p } });
  const visit = (id: unknown) => visits.findById(id).lean().exec();
  const tx = (orderId: string) =>
    txs.findOne({ gatewayOrderId: orderId }).lean().exec();

  async function paidVisit() {
    const v = await book();
    const o = await svc.start(userId, v.id);
    const p = rzp.pay(o.orderId, o.amount);
    await captured(p).expect(200);
    return { v, o, p, t: (await tx(o.orderId))! };
  }

  it('charges our own fee, and the same order when tried again', async () => {
    const v = await book();
    const a = await svc.start(userId, v.id);
    expect(a.amount).toBe(49950);
    expect((await svc.start(userId, v.id)).orderId).toBe(a.orderId);
    const video = await book({ consultMode: 'video' });
    expect((await svc.start(userId, video.id)).amount).toBe(30000);
  });

  it('refuses tests, cancelled visits and other people’s visits', async () => {
    const lab = await book({}, ProviderCategory.DIAGNOSTIC);
    await expect(svc.start(userId, lab.id)).rejects.toThrow('pay on site');
    const off = await book({ status: AppointmentStatus.CANCELLED_BY_PATIENT });
    await expect(svc.start(userId, off.id)).rejects.toThrow('no longer');
    const mine = await book();
    await expect(
      svc.start(new Types.ObjectId().toString(), mine.id),
    ).rejects.toThrow('not found');
  });

  it('confirms over HTTP, and only with a real signature', async () => {
    const v = await book();
    const o = await svc.start(userId, v.id);
    const p = rzp.pay(o.orderId, o.amount);
    const send = (signature: string) =>
      request(app.getHttpServer())
        .post('/payments/confirm')
        .send({ orderId: o.orderId, paymentId: p.id, signature });
    await send('0'.repeat(64)).expect(400);
    expect((await visit(v._id))!.paymentStatus).toBe('pending');
    const res = await send(sign(SECRET, `${o.orderId}|${p.id}`)).expect(200);
    expect(res.body.paymentStatus).toBe('paid');
    await expect(svc.start(userId, v.id)).rejects.toThrow('already paid');
  });

  it('does not count a payment that is not captured, or has another amount', async () => {
    const v = await book();
    const o = await svc.start(userId, v.id);
    await captured(rzp.pay(o.orderId, o.amount, 'authorized')).expect(200);
    await captured({ ...rzp.pay('order_none', 100), order_id: o.orderId });
    expect((await tx(o.orderId))!.status).toBe('PENDING');
  });

  it('turns away an event with a wrong signature', async () => {
    const v = await book();
    const o = await svc.start(userId, v.id);
    const p = rzp.pay(o.orderId, o.amount);
    await hook('payment.captured', { payment: { entity: p } }, 'x').expect(400);
    expect((await visit(v._id))!.paymentStatus).toBe('pending');
  });

  it('records a payment once however often it is reported', async () => {
    const v = await book();
    const o = await svc.start(userId, v.id);
    const p = rzp.pay(o.orderId, o.amount);
    const before = rzp.refunds.size;
    await Promise.all([1, 2, 3, 4].map(() => captured(p).expect(200)));
    await captured(p).expect(200);
    expect(await visit(v._id)).toMatchObject({
      paymentStatus: 'paid',
      fee: 499.5,
    });
    expect((await tx(o.orderId))!.status).toBe('SUCCESSFUL');
    expect(rzp.refunds.size).toBe(before);
  });

  it('gives the money back, once, when the clinic declines', async () => {
    const { v, o } = await paidVisit();
    const before = rzp.refunds.size;
    v.status = AppointmentStatus.CANCELLED_BY_PROVIDER;
    await v.save();
    await Promise.all([svc.visitDeclined(v._id), svc.visitDeclined(v._id)]);
    expect(await tx(o.orderId)).toMatchObject({
      status: 'REFUNDED',
      refundAmount: 499.5,
    });
    expect((await visit(v._id))!.paymentStatus).toBe('refunded');
    expect(rzp.refunds.size).toBe(before + 1);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['cancelled', { status: AppointmentStatus.CANCELLED_BY_PROVIDER }],
    ['paid at the desk', { paymentStatus: 'paid' }],
  ])(
    'gives back a payment that lands after the visit was %s',
    async (_n, set) => {
      const v = await book();
      const o = await svc.start(userId, v.id);
      await visits.updateOne({ _id: v._id }, { $set: set });
      const p = rzp.pay(o.orderId, o.amount);
      await Promise.all([captured(p), captured(p)]);
      expect((await tx(o.orderId))!.status).toBe('REFUNDED');
      expect((await rzp.paymentRefunds(p.id)).length).toBe(1);
    },
  );

  it('sends part refunds from the admin, and follows them to the end', async () => {
    const { v, o, p, t } = await paidVisit();
    await admin.refund(t._id.toString(), { amount: 100 });
    expect((await visit(v._id))!.paymentStatus).toBe('paid');
    const [r] = await rzp.paymentRefunds(p.id);
    expect(r.amount).toBe(10000);
    await hook('refund.processed', {
      refund: { entity: { ...r, status: 'processed' } },
    }).expect(200);
    await hook('refund.created', { refund: { entity: r } }).expect(200);
    expect((await tx(o.orderId))!).toMatchObject({
      status: 'PARTIALLY_REFUNDED',
      refundAmount: 100,
      gatewayRefunds: [{ status: 'processed' }],
    });
    await admin.refund(t._id.toString(), {});
    expect((await visit(v._id))!.paymentStatus).toBe('refunded');
  });

  it('takes a refused refund off the books and says so', async () => {
    const { v, o, t } = await paidVisit();
    rzp.failRefund = 'refused';
    await expect(admin.refund(t._id.toString(), {} as any)).rejects.toThrow(
      'nothing was refunded',
    );
    const after = (await tx(o.orderId))!;
    expect(after.status).toBe('SUCCESSFUL');
    expect(after.refundAmount).toBeUndefined();
    expect((await visit(v._id))!.paymentStatus).toBe('paid');
  });

  it.each(['lost', 'down'] as const)(
    'finishes a refund by timer when the answer was %s, without paying twice',
    async (how) => {
      const { v, o, p, t } = await paidVisit();
      rzp.failRefund = how;
      await admin.refund(t._id.toString(), {});
      expect((await tx(o.orderId))!.gatewayRefunds![0].status).toBe('sending');
      await txs.updateOne(
        { _id: t._id },
        { $set: { 'gatewayRefunds.0.at': new Date(Date.now() - 600_000) } },
      );
      rzp.failRefund = null;
      await svc.catchUp();
      expect((await tx(o.orderId))!.gatewayRefunds![0].status).toBe('sent');
      expect((await rzp.paymentRefunds(p.id)).length).toBe(1);
      expect((await visit(v._id))!.paymentStatus).toBe('refunded');
    },
  );

  it('puts a refund back when Razorpay reports it failed later', async () => {
    const { v, o, p, t } = await paidVisit();
    await admin.refund(t._id.toString(), {});
    const [r] = await rzp.paymentRefunds(p.id);
    const failed = { refund: { entity: { ...r, status: 'failed' } } };
    await hook('refund.failed', failed).expect(200);
    await hook('refund.failed', failed).expect(200);
    expect((await tx(o.orderId))!.status).toBe('SUCCESSFUL');
    expect((await visit(v._id))!.paymentStatus).toBe('paid');
  });

  it('records a refund made in the Razorpay dashboard once', async () => {
    const { o, p } = await paidVisit();
    const r = {
      id: 'rfnd_dash',
      payment_id: p.id,
      amount: 5000,
      status: 'processed',
      notes: [],
    };
    await hook('refund.processed', { refund: { entity: r } }).expect(200);
    await hook('refund.processed', { refund: { entity: r } }).expect(200);
    expect((await tx(o.orderId))!.refundAmount).toBe(50);
  });

  it('finds a payment by timer when the app closed and no event came', async () => {
    const v = await book();
    const o = await svc.start(userId, v.id);
    rzp.pay(o.orderId, o.amount);
    await txs.collection.updateOne(
      { gatewayOrderId: o.orderId },
      { $set: { createdAt: new Date(Date.now() - 600_000) } },
    );
    await svc.catchUp();
    expect((await visit(v._id))!.paymentStatus).toBe('paid');
  });

  it('gives up on an unpaid order after a day, but still takes a late payment', async () => {
    const v = await book();
    const o = await svc.start(userId, v.id);
    await txs.collection.updateOne(
      { gatewayOrderId: o.orderId },
      { $set: { createdAt: new Date(Date.now() - 25 * 3_600_000) } },
    );
    await svc.catchUp();
    expect((await tx(o.orderId))!.status).toBe('FAILED');
    await captured(rzp.pay(o.orderId, o.amount)).expect(200);
    expect((await visit(v._id))!.paymentStatus).toBe('paid');
  });
});
