import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { OnlinePaymentsService } from '../../core/payments/online-payments.service';
import { Transaction, TransactionDocument, TransactionStatus } from '../../core/payments/schemas/transaction.schema';
import { Provider, ProviderDocument } from '../../core/providers/schemas/provider.schema';
import { SystemSettings, SystemSettingsDocument } from '../settings/schemas/system-settings.schema';
import { QueryAdminPaymentsDto } from './dto/query-admin-payments.dto';
import { RefundPaymentDto } from './dto/refund-payment.dto';
import { AdminPaymentResponseDto } from './dto/admin-payment-response.dto';
import {
  COLLECTED_STATUSES,
  TAKEN_STATUSES,
  financeOverview,
  settlementRows,
  splitPayment,
} from './finance-ledger';

/** Money that was taken, all or part of which is still kept. */
const REFUNDABLE = [
  TransactionStatus.SUCCESSFUL,
  TransactionStatus.PARTIALLY_REFUNDED,
];
const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class AdminPaymentsService {
  constructor(
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<TransactionDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(SystemSettings.name)
    private readonly settingsModel: Model<SystemSettingsDocument>,
    private readonly online: OnlinePaymentsService,
  ) {}

  async findAll(query: QueryAdminPaymentsDto): Promise<AdminPaymentResponseDto[]> {
    const filter: any = {};

    if (query.currency) filter.currency = query.currency;
    if (query.status) filter.status = query.status;

    const transactions = await this.transactionModel
      .find(filter)
      .sort({ createdAt: -1 })
      .exec();

    return transactions.map((t) => this.toResponse(t));
  }

  /**
   * Gives money back, in full or in part, never more than was paid. A payment
   * made in the app is returned through Razorpay; any other is only recorded.
   */
  async refund(id: string, dto: RefundPaymentDto): Promise<AdminPaymentResponseDto> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Transaction not found');
    }
    const transaction = await this.transactionModel.findById(id).exec();
    if (!transaction) {
      throw new NotFoundException('Transaction not found');
    }

    if (!REFUNDABLE.includes(transaction.status))
      throw new BadRequestException(
        transaction.status === TransactionStatus.REFUNDED
          ? 'This payment has already been refunded in full'
          : 'Only a payment that went through can be refunded',
      );
    const before = transaction.refundAmount ?? 0;
    const left = round2(transaction.amount - before);
    const refund = dto.amount ?? left;
    if (!(refund > 0) || refund > left)
      throw new BadRequestException(
        `Up to ${left} ${transaction.currency} of this payment can still be refunded`,
      );

    const total = round2(before + refund);
    const sending = this.online.newRefund(transaction, refund);
    const saved = await this.transactionModel
      .findOneAndUpdate(
        // Unchanged since it was read: two clicks can't refund twice.
        {
          _id: transaction._id,
          status: transaction.status,
          refundAmount: transaction.refundAmount ?? null,
        },
        {
          $set: {
            status:
              total < transaction.amount
                ? TransactionStatus.PARTIALLY_REFUNDED
                : TransactionStatus.REFUNDED,
            refundedAt: new Date(),
            refundAmount: total,
            refundReason: dto.reason,
          },
          ...sending?.update,
        },
        { new: true },
      )
      .exec();
    if (!saved)
      throw new ConflictException(
        'This payment was just refunded by someone else. Refresh to see it.',
      );
    if (sending) await this.online.send(saved._id, sending.key);
    return this.toResponse(saved);
  }

  /** Marks collected fees as paid out to the partner; drives the payout status shown in the Partner Portal (P06). */
  async settle(ids: string[]): Promise<{ settled: number }> {
    const valid = ids.filter((id) => Types.ObjectId.isValid(id));
    const result = await this.transactionModel.updateMany(
      { _id: { $in: valid }, status: TransactionStatus.SUCCESSFUL, settlementStatus: { $ne: 'settled' } },
      { $set: { settlementStatus: 'settled', settledAt: new Date() } },
    );
    return { settled: result.modifiedCount };
  }

  private toResponse(transaction: TransactionDocument): AdminPaymentResponseDto {
    return {
      id: transaction.id,
      patientId: transaction.patientId.toString(),
      providerId: transaction.providerId.toString(),
      amount: transaction.amount,
      currency: transaction.currency,
      paymentMethod: transaction.paymentMethod,
      status: transaction.status,
      paidAt: transaction.paidAt?.toISOString(),
      refundedAt: transaction.refundedAt?.toISOString(),
      refundAmount: transaction.refundAmount,
      refundReason: transaction.refundReason,
    };
  }

  private async defaultFeePercent(): Promise<number> {
    const settings = await this.settingsModel
      .findOne()
      .select('defaultPlatformFeePercent')
      .lean()
      .exec();
    return settings?.defaultPlatformFeePercent ?? 15;
  }

  /** Totals from the payments themselves; all zero until money comes in. */
  async getFinanceOverview(only: { since?: Date; currency?: string } = {}) {
    const { since, currency } = only;
    const [payments, partners, defaultPct] = await Promise.all([
      this.transactionModel
        .find({
          status: { $in: TAKEN_STATUSES },
          ...(currency && { currency }),
          ...(since && {
            $or: [
              { paidAt: { $gte: since } },
              { paidAt: null, createdAt: { $gte: since } },
            ],
          }),
        })
        .select('providerId amount refundAmount status settlementStatus')
        .lean()
        .exec(),
      this.providerModel.find().select('type platformFeePercent').lean().exec(),
      this.defaultFeePercent(),
    ]);
    return financeOverview(payments, partners, defaultPct);
  }

  /** The payout queue: per partner, what is still to pay out and what was paid out. */
  async getSettlements() {
    const [payments, defaultPct] = await Promise.all([
      this.transactionModel
        .find({ status: { $in: COLLECTED_STATUSES } })
        .select('providerId amount refundAmount status settlementStatus paidAt createdAt settledAt')
        .lean()
        .exec(),
      this.defaultFeePercent(),
    ]);
    const ids = [...new Set(payments.map((t) => t.providerId?.toString()).filter(Boolean))];
    const partners = await this.providerModel
      .find({ _id: { $in: ids } })
      .select('name type platformFeePercent')
      .lean()
      .exec();
    return settlementRows(payments, partners, defaultPct);
  }

  /** AYUVA doesn't raise invoices to partners yet, so there are none to list. */
  async getInvoices(): Promise<never[]> {
    return [];
  }

  /**
   * Records the payout of the pending rows picked on the Finance page: their
   * payments are marked settled, which partners also see in their portal (P06).
   * The money itself is sent outside AYUVA.
   */
  async processSettlementBatch(settlementIds: string[]) {
    const providerIds = [
      ...new Set(
        settlementIds
          .filter((id) => typeof id === 'string' && id.endsWith(':pending'))
          .map((id) => id.slice(0, -':pending'.length))
          .filter((id) => Types.ObjectId.isValid(id)),
      ),
    ];
    const settledAt = new Date();
    const [payments, partners, defaultPct] = await Promise.all([
      providerIds.length
        ? this.transactionModel
            .find({
              providerId: { $in: providerIds },
              status: { $in: COLLECTED_STATUSES },
              settlementStatus: { $ne: 'settled' },
            })
            .select('providerId amount refundAmount status')
            .lean()
            .exec()
        : Promise.resolve([]),
      this.providerModel
        .find({ _id: { $in: providerIds } })
        .select('platformFeePercent')
        .lean()
        .exec(),
      this.defaultFeePercent(),
    ]);
    const feeById = new Map(partners.map((p) => [p._id.toString(), p.platformFeePercent]));
    const total = payments.reduce(
      (sum, t) =>
        sum + splitPayment(t, feeById.get(t.providerId.toString()) ?? defaultPct).payout,
      0,
    );
    if (payments.length) {
      await this.transactionModel.updateMany(
        { _id: { $in: payments.map((t) => t._id) }, settlementStatus: { $ne: 'settled' } },
        { $set: { settlementStatus: 'settled', settledAt } },
      );
    }
    return {
      processedCount: new Set(payments.map((t) => t.providerId.toString())).size,
      settledPayments: payments.length,
      totalDisbursed: Math.round(total * 100) / 100,
      batchReference: `BATCH-${settledAt.getTime()}`,
      status: 'settled',
      settledAt: settledAt.toISOString(),
    };
  }

  async applyManualAdjustment(dto: {
    targetEntity: string;
    originalAmount: number;
    adjustedAmount: number;
    reason: string;
    referenceId: string;
    actorName: string;
  }) {
    return {
      adjustmentId: `ADJ-${Date.now()}`,
      ...dto,
      appliedAt: new Date().toISOString(),
      status: 'approved_and_applied',
    };
  }
}
