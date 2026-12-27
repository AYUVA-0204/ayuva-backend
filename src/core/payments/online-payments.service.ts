import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import { LiveBus } from '../../common/live/live-bus.service';
import { AppNotificationsService } from '../../notifications/app-notifications.service';
import {
  Appointment,
  AppointmentDocument,
  AppointmentStatus,
} from '../appointments/schemas/appointment.schema';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
} from '../providers/schemas/provider.schema';
import {
  RazorpayClient,
  RazorpayError,
  RazorpayPayment,
  RazorpayRefund,
  toPaise,
} from './razorpay.client';
import {
  GatewayRefund,
  Transaction,
  TransactionDocument,
  TransactionStatus,
} from './schemas/transaction.schema';

const HOUR = 3_600_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

const UNPAID = [TransactionStatus.PENDING, TransactionStatus.FAILED];
const KEPT = [
  TransactionStatus.SUCCESSFUL,
  TransactionStatus.PARTIALLY_REFUNDED,
];
/** A visit that is off: money arriving for it goes back. */
const OFF = [
  AppointmentStatus.CANCELLED_BY_PATIENT,
  AppointmentStatus.CANCELLED_BY_PROVIDER,
  AppointmentStatus.REFUNDED,
];

export interface RazorpayEvent {
  event: string;
  payload?: {
    payment?: { entity: RazorpayPayment };
    refund?: { entity: RazorpayRefund };
  };
}

/**
 * Paying a consultation fee in the app. A booking stands with or without it:
 * unpaid, the clinic collects as before. Razorpay's own record decides whether
 * something was paid, never the app's word for it. Every step can safely run
 * twice, because the app, the webhook and the timer all report the same payment.
 */
@Injectable()
export class OnlinePaymentsService {
  private readonly logger = new Logger(OnlinePaymentsService.name);

  constructor(
    @InjectModel(Transaction.name)
    private readonly txModel: Model<TransactionDocument>,
    @InjectModel(Appointment.name)
    private readonly appointmentModel: Model<AppointmentDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    private readonly razorpay: RazorpayClient,
    private readonly notifications: AppNotificationsService,
    private readonly live: LiveBus,
  ) {}

  config() {
    return {
      enabled: this.razorpay.live,
      testMode: this.razorpay.keyId.startsWith('rzp_test_'),
    };
  }

  // ── Paying ──────────────────────────────────────────────────────────────

  /** What the app needs to open Razorpay's checkout for a booking. */
  async start(patientId: string, appointmentId: string) {
    if (!this.razorpay.live)
      throw new ServiceUnavailableException(
        'Online payment isn’t available right now. You can pay at the clinic',
      );
    const visit = await this.ownVisit(patientId, appointmentId);
    if (visit.paymentStatus === 'paid')
      throw new BadRequestException('This visit is already paid');
    if (
      ![AppointmentStatus.REQUESTED, AppointmentStatus.CONFIRMED].includes(
        visit.status,
      )
    )
      throw new BadRequestException('This visit can no longer be paid online');

    const provider = await this.providerModel.findById(visit.providerId).exec();
    if (!provider) throw new NotFoundException('Provider not found');
    // The server doesn't hold the price of a test picked in the app.
    if (provider.type === ProviderCategory.DIAGNOSTIC || visit.reason)
      throw new BadRequestException('Tests are paid for at the lab');
    const amount = round2(
      visit.fee ??
        (visit.consultMode === 'video'
          ? (provider.videoConsultFee ?? provider.consultationFee)
          : provider.consultationFee) ??
        0,
    );
    if (amount < 1)
      throw new BadRequestException('There is nothing to pay for this visit');

    // Trying again uses the same order, which can only ever be paid once.
    const open = await this.txModel
      .findOne({
        appointmentId: visit._id,
        gateway: 'razorpay',
        status: TransactionStatus.PENDING,
        amount,
      })
      .sort({ createdAt: -1 })
      .exec();
    let orderId = open?.gatewayOrderId;
    if (open && orderId && (await this.checkOrder(open)))
      throw new BadRequestException('This visit is already paid');
    if (!orderId) {
      const _id = new Types.ObjectId();
      orderId = (
        await this.ask(() =>
          this.razorpay.createOrder({
            amount,
            currency: 'INR',
            receipt: _id.toString(),
            notes: { appointmentId: visit.id },
          }),
        )
      ).id;
      await this.txModel.create({
        _id,
        patientId: visit.patientId,
        providerId: visit.providerId,
        appointmentId: visit._id,
        amount,
        currency: 'INR',
        status: TransactionStatus.PENDING,
        gateway: 'razorpay',
        gatewayOrderId: orderId,
      });
    }
    return {
      keyId: this.razorpay.keyId,
      orderId,
      amount: toPaise(amount),
      currency: 'INR',
      name: 'AYUVA',
      description: `Consultation with ${provider.name}`,
    };
  }

  /** The app is back from checkout. */
  async confirm(
    patientId: string,
    dto: { orderId: string; paymentId: string; signature: string },
  ) {
    const tx = await this.txModel
      .findOne({
        gatewayOrderId: dto.orderId,
        patientId: new Types.ObjectId(patientId),
      })
      .exec();
    if (!tx?.gatewayOrderId) throw new NotFoundException('Payment not found');
    if (
      !this.razorpay.checkoutSigned(
        tx.gatewayOrderId,
        dto.paymentId,
        dto.signature,
      )
    )
      throw new BadRequestException('This payment could not be verified');
    const payment = await this.ask(() => this.razorpay.payment(dto.paymentId));
    if (payment.order_id !== tx.gatewayOrderId)
      throw new BadRequestException('This payment could not be verified');
    await this.record(payment);
    return this.status(patientId, tx.appointmentId!.toString());
  }

  async status(patientId: string, appointmentId: string) {
    const visit = await this.ownVisit(patientId, appointmentId);
    const tx = await this.txModel
      .findOne({ appointmentId: visit._id, gateway: 'razorpay' })
      .sort({ paidAt: -1, createdAt: -1 })
      .exec();
    return {
      paymentStatus: visit.paymentStatus,
      online: tx
        ? {
            status: tx.status,
            amount: tx.amount,
            refundAmount: tx.refundAmount ?? 0,
            paidAt: tx.paidAt?.toISOString() ?? null,
          }
        : null,
    };
  }

  /** Writes down a payment Razorpay has taken. Anything not captured yet is left alone. */
  private async record(p: RazorpayPayment): Promise<void> {
    if (p.status !== 'captured' || !p.order_id) return;
    const found = await this.txModel
      .findOne({ gatewayOrderId: p.order_id })
      .exec();
    // Not ours: the Razorpay account can have other uses.
    if (!found) return;
    if (p.amount !== toPaise(found.amount) || p.currency !== found.currency) {
      this.logger.error(
        `Payment ${p.id} doesn't match its order ${p.order_id}: not recorded`,
      );
      return;
    }
    await this.txModel.updateOne(
      { _id: found._id, status: { $in: UNPAID } },
      {
        $set: {
          status: TransactionStatus.SUCCESSFUL,
          paidAt: new Date(),
          paymentMethod: p.method,
          gatewayPaymentId: p.id,
        },
      },
    );

    const paid = await this.appointmentModel.updateOne(
      {
        _id: found.appointmentId,
        paymentStatus: { $ne: 'paid' },
        transactionId: { $ne: found._id },
        status: { $nin: OFF },
      },
      {
        $set: {
          paymentStatus: 'paid',
          transactionId: found._id,
          fee: found.amount,
        },
      },
    );
    if (paid.modifiedCount) {
      this.live.publish(found.providerId, 'appointments');
      this.live.publish(found.providerId, 'billing');
      return;
    }
    const visit = await this.appointmentModel
      .findById(found.appointmentId)
      .select('transactionId')
      .lean()
      .exec();
    if (visit?.transactionId?.equals(found._id)) return;
    // Cancelled, or paid at the desk, while the patient was paying.
    await this.refundInFull(
      found._id,
      'The visit was cancelled or already paid when this payment arrived',
    );
  }

  // ── Giving money back ───────────────────────────────────────────────────

  /** The clinic turned the visit down: whatever was paid online goes back. */
  async visitDeclined(appointmentId: Types.ObjectId): Promise<void> {
    const paid = await this.txModel
      .find({ appointmentId, gateway: 'razorpay', status: { $in: KEPT } })
      .select('_id')
      .lean()
      .exec();
    for (const t of paid)
      await this.refundInFull(t._id, 'The clinic declined the visit');
  }

  /**
   * Part of the update that records a refund, so that no refund is ever on
   * the books without its money being sent. Empty for payments taken by hand.
   */
  newRefund(tx: Transaction, amount: number) {
    if (tx.gateway !== 'razorpay') return null;
    const entry: GatewayRefund = {
      key: `rfd_${new Types.ObjectId().toString()}`,
      amount,
      status: 'sending',
      at: new Date(),
    };
    return { key: entry.key, update: { $push: { gatewayRefunds: entry } } };
  }

  /**
   * Sends a refund that was just recorded. If Razorpay refuses, the record is
   * taken back and this throws. If it can't be reached, the timer tries again.
   */
  async send(txId: Types.ObjectId, key: string): Promise<void> {
    const tx = await this.txModel.findById(txId).exec();
    const entry = tx?.gatewayRefunds?.find((r) => r.key === key);
    if (!tx?.gatewayPaymentId || entry?.status !== 'sending') return;
    try {
      const refund = await this.razorpay.refund(
        tx.gatewayPaymentId,
        entry.amount,
        key,
      );
      await this.refundMoved(tx._id, key, refund);
    } catch (err) {
      if (!(err instanceof RazorpayError) || !err.refused) {
        this.logger.warn(`Refund ${key} will be tried again`);
        return;
      }
      // "Already refunded" can mean an earlier try did go through.
      const earlier = await this.razorpay
        .paymentRefunds(tx.gatewayPaymentId)
        .catch(() => null);
      if (!earlier) return;
      const done = earlier.find((r) => keyOf(r) === key);
      if (!done) {
        await this.undoRefund(tx._id, key, err.message);
        throw new BadGatewayException(
          `Razorpay refused this refund, so nothing was refunded: ${err.message}`,
        );
      }
      await this.refundMoved(tx._id, key, done);
    }
    await this.markVisitRefunded(tx._id);
  }

  private async refundInFull(txId: Types.ObjectId, reason: string) {
    const tx = await this.txModel.findById(txId).exec();
    if (!tx || !KEPT.includes(tx.status)) return;
    const left = round2(tx.amount - (tx.refundAmount ?? 0));
    const refund = this.newRefund(tx, left);
    if (!refund || left <= 0) return;
    const saved = await this.txModel.updateOne(
      {
        _id: tx._id,
        status: tx.status,
        refundAmount: tx.refundAmount ?? null,
      },
      {
        $set: {
          status: TransactionStatus.REFUNDED,
          refundAmount: tx.amount,
          refundedAt: new Date(),
          refundReason: reason,
        },
        ...refund.update,
      },
    );
    // Someone else is refunding it at this moment.
    if (!saved.modifiedCount) return;
    try {
      await this.send(tx._id, refund.key);
    } catch (err) {
      this.logger.error(
        `Refund of payment ${tx.id} needs a person: ${(err as Error).message}`,
      );
      return;
    }
    await this.notifications
      .create(tx.patientId.toString(), {
        trigger: 'payment_refund',
        category: 'general',
        title: 'Your payment is being refunded',
        message: `₹${left} is going back to the way you paid. Banks usually take 5–7 working days.`,
        lockScreenText: 'Your refund has started',
        actionRoute: '/appointments',
      })
      .catch(() => undefined);
  }

  private async refundMoved(
    txId: Types.ObjectId,
    key: string,
    refund: RazorpayRefund,
  ) {
    if (refund.status === 'failed')
      return this.undoRefund(txId, key, 'Razorpay could not complete it');
    const processed = refund.status === 'processed';
    await this.txModel.updateOne(
      {
        _id: txId,
        gatewayRefunds: {
          $elemMatch: {
            key,
            // Events can arrive out of order: never step back.
            status: { $in: processed ? ['sending', 'sent'] : ['sending'] },
          },
        },
      },
      {
        $set: {
          'gatewayRefunds.$.status': processed ? 'processed' : 'sent',
          'gatewayRefunds.$.refundId': refund.id,
        },
      },
    );
  }

  /** The money didn't go back after all, so the books mustn't say it did. */
  private async undoRefund(txId: Types.ObjectId, key: string, error: string) {
    for (let i = 0; i < 5; i++) {
      const tx = await this.txModel.findById(txId).exec();
      const entry = tx?.gatewayRefunds?.find((r) => r.key === key);
      if (!tx || !entry || entry.status === 'failed') return;
      const left = Math.max(0, round2((tx.refundAmount ?? 0) - entry.amount));
      const saved = await this.txModel.updateOne(
        {
          _id: txId,
          refundAmount: tx.refundAmount ?? null,
          gatewayRefunds: { $elemMatch: { key, status: entry.status } },
        },
        {
          $set: {
            status: left
              ? TransactionStatus.PARTIALLY_REFUNDED
              : TransactionStatus.SUCCESSFUL,
            'gatewayRefunds.$.status': 'failed',
            'gatewayRefunds.$.error': error,
            ...(left && { refundAmount: left }),
          },
          ...(!left && {
            $unset: { refundAmount: 1, refundedAt: 1, refundReason: 1 },
          }),
        },
      );
      if (!saved.modifiedCount) continue;
      await this.appointmentModel.updateOne(
        { transactionId: txId, paymentStatus: 'refunded' },
        { $set: { paymentStatus: 'paid' } },
      );
      this.logger.error(`Refund ${key} failed and was taken off the books`);
      return;
    }
    this.logger.error(`Refund ${key} failed but could not be taken back`);
  }

  private async markVisitRefunded(txId: Types.ObjectId) {
    const tx = await this.txModel.findById(txId).exec();
    if (tx?.status !== TransactionStatus.REFUNDED) return;
    await this.appointmentModel.updateOne(
      { transactionId: txId, paymentStatus: 'paid' },
      { $set: { paymentStatus: 'refunded' } },
    );
    this.live.publish(tx.providerId, 'appointments');
    this.live.publish(tx.providerId, 'billing');
  }

  /** A refund Razorpay tells us about: one of ours, or one made in its dashboard. */
  private async refundReported(r: RazorpayRefund): Promise<void> {
    const key = keyOf(r) ?? `rzp_${r.id}`;
    for (let i = 0; i < 5; i++) {
      const tx = await this.txModel
        .findOne({ gatewayPaymentId: r.payment_id })
        .exec();
      if (!tx) return;
      if (tx.gatewayRefunds?.some((e) => e.key === key)) {
        await this.refundMoved(tx._id, key, r);
        return;
      }
      if (r.status === 'failed') return;
      const total = round2((tx.refundAmount ?? 0) + r.amount / 100);
      const saved = await this.txModel.updateOne(
        {
          _id: tx._id,
          refundAmount: tx.refundAmount ?? null,
          'gatewayRefunds.key': { $ne: key },
        },
        {
          $set: {
            status:
              total < tx.amount
                ? TransactionStatus.PARTIALLY_REFUNDED
                : TransactionStatus.REFUNDED,
            refundAmount: Math.min(total, tx.amount),
            refundedAt: new Date(),
            refundReason: 'Refunded in the Razorpay dashboard',
          },
          $push: {
            gatewayRefunds: {
              key,
              amount: r.amount / 100,
              status: r.status === 'processed' ? 'processed' : 'sent',
              refundId: r.id,
              at: new Date(),
            } satisfies GatewayRefund,
          },
        },
      );
      if (!saved.modifiedCount) continue;
      await this.markVisitRefunded(tx._id);
      return;
    }
    throw new Error(`Refund ${r.id} could not be recorded`);
  }

  // ── Razorpay calling us, and us asking Razorpay ─────────────────────────

  /** Failing here makes Razorpay send the event again, for up to a day. */
  async event(raw: Buffer, signature: string): Promise<void> {
    if (!this.razorpay.webhookSigned(raw, signature))
      throw new BadRequestException('Invalid signature');
    const e = JSON.parse(raw.toString('utf8')) as RazorpayEvent;
    const payment = e.payload?.payment?.entity;
    const refund = e.payload?.refund?.entity;
    if (e.event === 'payment.captured' && payment) await this.record(payment);
    if (e.event.startsWith('refund.') && refund)
      await this.refundReported(refund);
  }

  /** For when the app closed mid-payment and the webhook never came. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async catchUp(): Promise<void> {
    if (!this.razorpay.live) return;
    const now = Date.now();
    const unpaid = await this.txModel
      .find({
        gateway: 'razorpay',
        status: TransactionStatus.PENDING,
        createdAt: { $lt: new Date(now - 5 * 60_000) },
      })
      .sort({ gatewayCheckedAt: 1 })
      .limit(50)
      .exec();
    for (const tx of unpaid) {
      try {
        const paid = await this.checkOrder(tx);
        // Given up on. A late payment is still recorded if one arrives.
        if (!paid && tx.createdAt!.getTime() < now - 24 * HOUR)
          await this.txModel.updateOne(
            { _id: tx._id, status: TransactionStatus.PENDING },
            { $set: { status: TransactionStatus.FAILED } },
          );
      } catch (err) {
        this.logger.warn(
          `Could not check payment ${tx.id}: ${(err as Error).message}`,
        );
      }
    }

    const refunding = await this.txModel
      .find({
        gatewayRefunds: {
          $elemMatch: {
            status: 'sending',
            at: { $lt: new Date(now - 2 * 60_000) },
          },
        },
      })
      .limit(50)
      .exec();
    for (const tx of refunding)
      for (const r of tx.gatewayRefunds ?? [])
        if (r.status === 'sending')
          await this.send(tx._id, r.key).catch((err: Error) =>
            this.logger.error(`Refund ${r.key}: ${err.message}`),
          );
  }

  /** Asks Razorpay whether an order was paid, and records it if so. */
  private async checkOrder(tx: TransactionDocument): Promise<boolean> {
    await this.txModel.updateOne(
      { _id: tx._id },
      { $set: { gatewayCheckedAt: new Date() } },
    );
    const payments = await this.ask(() =>
      this.razorpay.orderPayments(tx.gatewayOrderId!),
    );
    const captured = payments.find((p) => p.status === 'captured');
    if (captured) await this.record(captured);
    return !!captured;
  }

  private async ask<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      this.logger.error(`Razorpay: ${(err as Error).message}`);
      throw new BadGatewayException(
        'The payment service didn’t answer. Please try again in a minute',
      );
    }
  }

  private async ownVisit(patientId: string, id: string) {
    const visit = Types.ObjectId.isValid(id)
      ? await this.appointmentModel
          .findOne({ _id: id, patientId: new Types.ObjectId(patientId) })
          .exec()
      : null;
    if (!visit) throw new NotFoundException('Appointment not found');
    return visit;
  }
}

function keyOf(r: RazorpayRefund): string | undefined {
  return Array.isArray(r.notes) ? undefined : r.notes?.ayuvaRefund;
}
