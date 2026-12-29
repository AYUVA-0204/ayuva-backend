import { OnlinePaymentsService } from '../../core/payments/online-payments.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { LiveBus } from '../../common/live/live-bus.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import { PartnerChargesService } from './partner-charges.service';
import { PartnerPatientsService } from '../clinical/partner-patients.service';
import {
  AdmissionDocument,
  PartnerAdmission,
} from './schemas/admission.schema';
import {
  ClaimStatus,
  InsuranceClaim,
  InsuranceClaimDocument,
} from './schemas/insurance-claim.schema';
import {
  BillPaymentDocument,
  BillPaymentPart,
  DeskPaymentMethod,
  PartnerBillPayment,
} from './schemas/bill-payment.schema';
import {
  PartnerCounter,
  PartnerCounterDocument,
} from '../clinical/schemas/partner-counter.schema';
import { User, UserDocument } from '../../core/users/schemas/user.schema';
import {
  Appointment,
  AppointmentDocument,
} from '../../core/appointments/schemas/appointment.schema';
import {
  Transaction,
  TransactionDocument,
  TransactionStatus,
} from '../../core/payments/schemas/transaction.schema';
import { RecordBillPaymentDto, VoidBillPaymentDto } from './dto/hospital.dto';

const money = (v: number) => Math.round(v * 100) / 100;

export type BillPaymentRow = PartnerBillPayment & {
  _id: Types.ObjectId;
  createdAt?: Date;
};

/**
 * Billing-desk receipts for Billing & Claims. A hospital bill is often settled
 * through several streams (e.g. a cash deposit plus the insurer's share), so
 * each receipt keeps one entry per method and the ledger totals each method
 * separately.
 */
@Injectable()
export class PartnerBillPaymentsService {
  constructor(
    @InjectModel(PartnerBillPayment.name)
    private readonly paymentModel: Model<BillPaymentDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(InsuranceClaim.name)
    private readonly claimModel: Model<InsuranceClaimDocument>,
    @InjectModel(PartnerCounter.name)
    private readonly counterModel: Model<PartnerCounterDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(Transaction.name)
    private readonly txModel: Model<TransactionDocument>,
    @InjectModel(Appointment.name)
    private readonly appointmentModel: Model<AppointmentDocument>,
    private readonly patients: PartnerPatientsService,
    private readonly audit: AuditLogService,
    private readonly live: LiveBus,
    private readonly online: OnlinePaymentsService,
    private readonly charges: PartnerChargesService,
  ) {}

  /** `walletApproved`: the patient has just approved this charge with their code. */
  async create(
    actor: PartnerActor,
    dto: RecordBillPaymentDto,
    { walletApproved = false } = {},
  ) {
    const fromWallet = money(
      dto.parts
        .filter((p) => p.method === DeskPaymentMethod.AYUVA_CARE_PAY)
        .reduce((s, p) => s + p.amount, 0),
    );
    if (fromWallet > 0 && !walletApproved)
      throw new BadRequestException(
        'AYUVA Care Pay can’t be recorded at the desk: the patient has to approve it first. Nothing was taken. Choose another way to pay',
      );
    let patientId: Types.ObjectId | undefined;
    let patientName = dto.patientName?.trim();
    let admission: AdmissionDocument | null = null;
    if (dto.admissionId) {
      admission = await this.admissionModel.findOne({
        _id: dto.admissionId,
        providerId: actor.provider._id,
      });
      if (!admission) throw new NotFoundException('Admission not found');
      patientId = admission.patientId;
      patientName = admission.patientName;
    } else if (dto.patientId) {
      const patient = await this.patients.assertLinked(actor, dto.patientId);
      patientId = patient._id;
      patientName = patient.fullName;
    }
    if (!patientName)
      throw new BadRequestException(
        'Link an admission or patient, or enter the patient’s name',
      );
    const visit = dto.appointmentId
      ? await this.unpaidVisit(actor, dto.appointmentId, patientId)
      : null;

    const claims = await this.claimsFor(actor, dto, admission);
    const parts: BillPaymentPart[] = dto.parts.map((p) => {
      const claim = p.claimId ? claims.get(p.claimId) : undefined;
      return {
        method: p.method,
        amount: money(p.amount),
        reference: p.reference?.trim() || undefined,
        claimId: claim?._id,
        claimNo: claim?.claimNo,
      };
    });
    const receivedAt = new Date();
    const invoiceNo = await this.nextInvoiceNo(actor.provider._id);
    const receiptNo = await this.newNumber(receivedAt);
    if (fromWallet > 0) await this.takeFromWallet(patientId, fromWallet);
    const saving = this.paymentModel.create({
      receiptNo,
      invoiceNo,
      memberId:
        dto.memberId && Types.ObjectId.isValid(dto.memberId)
          ? new Types.ObjectId(dto.memberId)
          : undefined,
      providerId: actor.provider._id,
      patientId,
      patientName,
      admissionId: admission?._id,
      description: dto.description?.trim() || undefined,
      parts,
      total: money(parts.reduce((s, p) => s + p.amount, 0)),
      ...(fromWallet > 0 && { walletHeld: fromWallet }),
      receivedAt,
      recordedByName: actor.member.fullName,
    });
    const payment = await saving.catch(async (err) => {
      // No receipt, so the patient keeps their money.
      if (fromWallet > 0) await this.addToWallet(patientId, fromWallet);
      throw err;
    });
    await this.record(actor, AuditAction.PARTNER_PAYMENT_RECORD, payment, {
      total: payment.total,
      methods: parts.map((p) => p.method).join(' + '),
      ...(visit ? { appointmentId: visit.id } : {}),
    });
    if (visit) {
      // Paid now, so the desk doesn't take the fee a second time.
      await this.appointmentModel
        .updateOne(
          { _id: visit._id, paymentStatus: { $ne: 'paid' } },
          { $set: { paymentStatus: 'paid', receiptNo: payment.receiptNo } },
        )
        .exec();
      this.live.publish(actor.provider._id, 'appointments');
    }
    this.live.publish(actor.provider._id, 'billing');
    return this.row(payment.toObject());
  }

  /** The whole amount or nothing, in one step, so a balance is never spent twice. */
  private async takeFromWallet(
    patientId: Types.ObjectId | undefined,
    amount: number,
  ) {
    const taken = patientId
      ? await this.userModel
          .updateOne(
            { _id: patientId, medicalWalletBalance: { $gte: amount } },
            { $inc: { medicalWalletBalance: -amount } },
          )
          .exec()
      : null;
    if (!taken?.modifiedCount)
      throw new ConflictException(
        `The patient’s Medical Wallet doesn’t hold ₹${amount}. Nothing was taken`,
      );
  }

  private addToWallet(patientId: Types.ObjectId | undefined, amount: number) {
    return this.userModel
      .updateOne({ _id: patientId }, { $inc: { medicalWalletBalance: amount } })
      .exec();
  }

  /** A visit of this organisation, for this patient, that hasn't been paid yet. */
  private async unpaidVisit(
    actor: PartnerActor,
    appointmentId: string,
    patientId: Types.ObjectId | undefined,
  ) {
    const visit = await this.appointmentModel
      .findOne({ _id: appointmentId, providerId: actor.provider._id })
      .exec();
    if (!visit) throw new NotFoundException('Visit not found');
    if (!patientId || !visit.patientId?.equals(patientId))
      throw new BadRequestException('That visit is for another patient');
    if (visit.paymentStatus === 'paid')
      throw new BadRequestException('This visit is already paid');
    return visit;
  }

  /** Voided receipts stay listed, struck through, but leave every total. */
  async void(actor: PartnerActor, id: string, dto: VoidBillPaymentDto) {
    const payment = Types.ObjectId.isValid(id)
      ? await this.paymentModel.findOne({
          _id: id,
          providerId: actor.provider._id,
        })
      : null;
    if (!payment) throw new NotFoundException('Receipt not found');
    if (payment.voidedAt)
      throw new BadRequestException('This receipt is already void');
    if (payment.refunded)
      throw new BadRequestException(
        'Money was already refunded on this receipt. Refund the rest instead',
      );
    if (payment.walletHeld)
      throw new BadRequestException(
        'This was paid from the patient’s Medical Wallet. Refund it to the wallet instead, so they get the money back',
      );
    payment.voidedAt = new Date();
    payment.voidedByName = actor.member.fullName;
    payment.voidReason = dto.reason.trim();
    await payment.save();
    await this.record(actor, AuditAction.PARTNER_PAYMENT_VOID, payment, {
      total: payment.total,
      reason: payment.voidReason,
    });
    this.live.publish(actor.provider._id, 'billing');
    return this.row(payment.toObject());
  }

  /**
   * Gives money back against a receipt, never more than was taken; and to the
   * Medical Wallet, never more than came out of it for this receipt.
   */
  async refund(
    actor: PartnerActor,
    id: string,
    r: {
      amount: number;
      method: DeskPaymentMethod;
      reason: string;
      destination?: 'wallet' | 'original';
    },
  ): Promise<string> {
    const amount = money(r.amount);
    const refundNo = `RFD-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
    const toWallet =
      r.destination === 'wallet' ||
      r.method === DeskPaymentMethod.AYUVA_CARE_PAY;
    const destination = toWallet ? 'wallet' : 'original';
    const payment = Types.ObjectId.isValid(id)
      ? await this.paymentModel.findOneAndUpdate(
          {
            _id: id,
            providerId: actor.provider._id,
            voidedAt: null,
            // Checked in the same write, so two refunds can't overshoot together.
            ...(toWallet && { walletHeld: { $gte: amount - 0.001 } }),
            $expr: {
              $lte: [
                { $add: [{ $ifNull: ['$refunded', 0] }, amount] },
                { $add: ['$total', 0.001] },
              ],
            },
          },
          {
            $inc: {
              refunded: amount,
              ...(toWallet && { walletHeld: -amount }),
            },
            $push: {
              refunds: {
                refundNo,
                amount,
                method: r.method,
                reason: r.reason,
                at: new Date(),
                byName: actor.member.fullName,
                destination,
              },
            },
          },
          { returnDocument: 'after' },
        )
      : null;
    if (!payment)
      throw new BadRequestException(
        toWallet
          ? 'Only money that came from the patient’s Medical Wallet can go back to it, and this receipt doesn’t have that much. Choose a counter refund, or void the receipt if it was never paid'
          : 'That is more than is left on this receipt, or the receipt is void',
      );
    if (toWallet) await this.addToWallet(payment.patientId, amount);
    await this.record(actor, AuditAction.PARTNER_PAYMENT_RECORD, payment, {
      refund: refundNo,
      amount,
      reason: r.reason,
      destination,
    });
    this.live.publish(actor.provider._id, 'billing');
    return refundNo;
  }

  /** Refunds an online AYUVA payment (full or partial), reversing split & optionally crediting wallet. */
  async refundOnline(
    actor: PartnerActor,
    id: string,
    r: {
      amount: number;
      method: DeskPaymentMethod;
      reason: string;
      destination?: 'wallet' | 'original';
    },
  ): Promise<{ refundNo: string }> {
    const amount = money(r.amount);
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Transaction not found');
    const tx = await this.txModel
      .findOne({ _id: id, providerId: actor.provider._id })
      .exec();
    if (!tx) throw new NotFoundException('Transaction not found');
    if (
      ![
        TransactionStatus.SUCCESSFUL,
        TransactionStatus.PARTIALLY_REFUNDED,
      ].includes(tx.status)
    ) {
      throw new BadRequestException('Only successful payments can be refunded');
    }
    const already = tx.refundAmount ?? 0;
    const remaining = money(tx.amount - already);
    if (amount > remaining + 0.001) {
      throw new BadRequestException(
        `Only Rs. ${remaining} is left to refund on this payment`,
      );
    }
    const newRefunded = money(already + amount);
    const refundNo = `RFD-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
    const destination =
      r.destination ??
      (r.method === DeskPaymentMethod.AYUVA_CARE_PAY ? 'wallet' : 'original');

    // To the wallet, the money stays with AYUVA; otherwise it goes back through Razorpay.
    const sending =
      destination === 'wallet' ? null : this.online.newRefund(tx, amount);

    // Only while the total refunded is still what was read above, so a double click can't refund twice.
    const saved = await this.txModel.updateOne(
      { _id: tx._id, refundAmount: tx.refundAmount ?? null },
      {
        $set: {
          refundAmount: newRefunded,
          refundReason: r.reason,
          refundedAt: new Date(),
          status:
            newRefunded >= tx.amount - 0.001
              ? TransactionStatus.REFUNDED
              : TransactionStatus.PARTIALLY_REFUNDED,
          metadata: {
            ...(tx.metadata ?? {}),
            refundNo,
            refundDestination: destination,
            refundedBy: actor.member.fullName,
          },
        },
        ...sending?.update,
      },
    );
    if (!saved.modifiedCount)
      throw new ConflictException(
        'This payment was refunded a moment ago. Refresh the page before refunding again',
      );

    if (sending) await this.online.send(tx._id, sending.key);
    if (destination === 'wallet') await this.addToWallet(tx.patientId, amount);
    await this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_PAYMENT_RECORD,
      targetType: 'Transaction',
      targetId: tx.id,
      metadata: {
        providerId: actor.provider.id,
        patientId: tx.patientId?.toString(),
        refund: refundNo,
        amount,
        reason: r.reason,
        destination,
      },
      ipAddress: actor.ip,
    });
    this.live.publish(actor.provider._id, 'billing');
    return { refundNo };
  }

  /** Receipts in force received since `from`. */
  since(providerId: Types.ObjectId, from: Date): Promise<BillPaymentRow[]> {
    return this.paymentModel
      .find({ providerId, receivedAt: { $gte: from }, voidedAt: null })
      .lean<BillPaymentRow[]>()
      .exec();
  }

  /** The latest receipts, voided ones included, for Recent transactions. */
  latest(providerId: Types.ObjectId, limit: number): Promise<BillPaymentRow[]> {
    return this.paymentModel
      .find({ providerId })
      .sort({ receivedAt: -1 })
      .limit(limit)
      .lean<BillPaymentRow[]>()
      .exec();
  }

  /**
   * One patient's bills here, for their profile: each stay with its balance,
   * and every payment (desk receipts and online ones), newest first. Payments
   * are null for a role that sees a stay's charges but not the receipts.
   */
  async forPatient(actor: PartnerActor, id: string) {
    const patient = await this.patients.assertLinked(actor, id);
    const mine = { providerId: actor.provider._id, patientId: patient._id };
    const stays = await this.admissionModel
      .find(mine)
      .sort({ admittedAt: -1 })
      .select('admissionNo patientName status admittedAt dischargedAt')
      .exec();
    const balances = await this.charges.balances(
      actor,
      stays.map((a) => a.id),
    );
    const none = { total: 0, paid: 0, balance: 0 };
    return {
      stays: stays.map((a) => ({
        id: a.id,
        admissionNo: a.admissionNo,
        patientName: a.patientName,
        status: a.status,
        admittedAt: a.admittedAt.toISOString(),
        dischargedAt: a.dischargedAt?.toISOString() ?? null,
        ...(balances.get(a.id) ?? none),
      })),
      payments: actor.permissions.includes(Perm.BILLING_VIEW)
        ? await this.paymentsOf(
            mine,
            patient.fullName,
            new Map(stays.map((a) => [a.id, a.admissionNo])),
          )
        : null,
    };
  }

  private async paymentsOf(
    mine: { providerId: Types.ObjectId; patientId: Types.ObjectId },
    patientName: string,
    admissionNos: Map<string, string>,
  ) {
    const [desk, online] = await Promise.all([
      this.paymentModel
        .find(mine)
        .sort({ receivedAt: -1 })
        .limit(100)
        .lean<BillPaymentRow[]>()
        .exec(),
      this.txModel.find(mine).sort({ createdAt: -1 }).limit(100).exec(),
    ]);
    const at = (p: { paidAt: string | null; createdAt: string }) =>
      p.paidAt ?? p.createdAt;
    return [
      ...desk.map((p) => {
        const row = this.row(p);
        const stay = admissionNos.get(p.admissionId?.toString() ?? '');
        return { ...row, description: row.description ?? stay ?? null };
      }),
      ...online.map((t) => this.onlineRow(t, patientName)),
    ].sort((a, b) => at(b).localeCompare(at(a)));
  }

  /** An online payment, as Recent transactions lists it. */
  onlineRow(t: TransactionDocument, patientName: string) {
    const meta = (t.metadata ?? {}) as Record<string, string>;
    const refunded = t.refundAmount ?? 0;
    return {
      id: t.id,
      source: 'online' as const,
      receiptNo: `AYV-${t.id.slice(-8).toUpperCase()}`,
      invoiceNo: null,
      patientName,
      description: null,
      amount: t.amount,
      currency: t.currency,
      method: t.paymentMethod ?? null,
      methods: t.paymentMethod
        ? [
            {
              method: t.paymentMethod,
              amount: t.amount,
              reference: null,
              claimNo: null,
            },
          ]
        : [],
      split: false,
      status: t.status,
      settlementStatus: t.settlementStatus,
      paidAt: t.paidAt?.toISOString() ?? null,
      createdAt: (t.createdAt ?? new Date()).toISOString(),
      recordedByName: null,
      voidReason: null,
      refunded,
      refunds: refunded
        ? [
            {
              refundNo: meta.refundNo ?? `RFD-${t.id.slice(-6).toUpperCase()}`,
              amount: refunded,
              method:
                meta.refundDestination === 'wallet'
                  ? 'ayuva_care_pay'
                  : (t.paymentMethod ?? 'online'),
              reason: t.refundReason ?? 'Refunded',
              at: (t.refundedAt ?? new Date()).toISOString(),
              byName: meta.refundedBy ?? null,
            },
          ]
        : [],
    };
  }

  /** Same shape as an online transaction row, plus each method's share. */
  row(p: BillPaymentRow) {
    const methods = p.parts.map((x) => ({
      method: x.method,
      amount: x.amount,
      reference: x.reference ?? null,
      claimNo: x.claimNo ?? null,
    }));
    return {
      id: p._id.toString(),
      source: 'desk' as const,
      receiptNo: p.receiptNo,
      invoiceNo: p.invoiceNo ?? null,
      patientName: p.patientName,
      description: p.description ?? null,
      amount: p.total,
      currency: 'INR',
      method: methods.length > 1 ? 'split' : (methods[0]?.method ?? null),
      methods,
      split: methods.length > 1,
      status: p.voidedAt ? 'VOID' : 'SUCCESSFUL',
      settlementStatus: 'desk',
      paidAt: p.receivedAt.toISOString(),
      createdAt: (p.createdAt ?? p.receivedAt).toISOString(),
      recordedByName: p.recordedByName ?? null,
      voidReason: p.voidReason ?? null,
      refunded: p.refunded ?? 0,
      walletHeld: p.walletHeld ?? 0,
      refunds: (p.refunds ?? []).map((r) => ({
        refundNo: r.refundNo,
        amount: r.amount,
        method: r.method,
        reason: r.reason,
        at: r.at.toISOString(),
        byName: r.byName ?? null,
      })),
    };
  }

  /**
   * Insurance shares linked to a claim: the claim must belong to this bill and
   * not be rejected, and all receipts together can't bill the insurer for more
   * than it approved (or, before a decision, than was claimed).
   */
  private async claimsFor(
    actor: PartnerActor,
    dto: RecordBillPaymentDto,
    admission: AdmissionDocument | null,
  ) {
    const asked = new Map<string, number>();
    for (const p of dto.parts) {
      if (!p.claimId) continue;
      if (p.method !== DeskPaymentMethod.INSURANCE)
        throw new BadRequestException(
          'Only an insurance share can be linked to a claim',
        );
      asked.set(p.claimId, (asked.get(p.claimId) ?? 0) + p.amount);
    }
    const claims = new Map<string, InsuranceClaimDocument>();
    for (const [claimId, amount] of asked) {
      const claim = await this.claimModel.findOne({
        _id: claimId,
        providerId: actor.provider._id,
      });
      if (!claim) throw new NotFoundException('Claim not found');
      if (
        admission &&
        claim.admissionId &&
        !claim.admissionId.equals(admission._id)
      )
        throw new BadRequestException(
          `${claim.claimNo} belongs to a different admission`,
        );
      if (claim.status === ClaimStatus.REJECTED)
        throw new BadRequestException(
          `${claim.claimNo} was rejected — collect this share another way`,
        );
      const [billed] = await this.paymentModel.aggregate<{ total: number }>([
        {
          $match: {
            providerId: actor.provider._id,
            voidedAt: null,
            'parts.claimId': claim._id,
          },
        },
        { $unwind: '$parts' },
        { $match: { 'parts.claimId': claim._id } },
        { $group: { _id: null, total: { $sum: '$parts.amount' } } },
      ]);
      const cover = claim.amountApproved ?? claim.amountClaimed;
      const already = billed?.total ?? 0;
      if (money(already + amount) > cover)
        throw new BadRequestException(
          `${claim.claimNo} covers ₹${cover}${already ? ` and ₹${already} is already billed to it` : ''} — lower the insurance share`,
        );
      claims.set(claimId, claim);
    }
    return claims;
  }

  private async nextInvoiceNo(providerId: Types.ObjectId) {
    const c = await this.counterModel
      .findOneAndUpdate(
        { providerId, key: 'invoice' },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' },
      )
      .exec();
    return `INV-${String(c.seq).padStart(4, '0')}`;
  }

  private async newNumber(at: Date) {
    const day = at.toISOString().slice(2, 10).replace(/-/g, '');
    for (let i = 0; i < 5; i++) {
      const candidate = `RCT-${day}-${randomBytes(2).toString('hex').toUpperCase()}`;
      if (!(await this.paymentModel.exists({ receiptNo: candidate })))
        return candidate;
    }
    throw new Error('Could not allocate a receipt number');
  }

  private record(
    actor: PartnerActor,
    action: AuditAction,
    p: BillPaymentDocument,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      targetType: 'PartnerBillPayment',
      targetId: p.id,
      metadata: {
        providerId: actor.provider.id,
        ...(p.patientId && { patientId: p.patientId.toString() }),
        label: p.receiptNo,
        ...metadata,
      },
      ipAddress: actor.ip,
    });
  }
}
