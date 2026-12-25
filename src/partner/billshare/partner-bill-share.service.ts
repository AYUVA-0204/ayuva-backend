import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { escapeRegExp } from '../../common/utils/regex.util';
import {
  FamilyAccess,
  FamilyAccessDocument,
} from '../../core/family/schemas/family-access.schema';
import {
  Transaction,
  TransactionDocument,
  TransactionStatus,
} from '../../core/payments/schemas/transaction.schema';
import {
  Provider,
  ProviderDocument,
} from '../../core/providers/schemas/provider.schema';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';
import {
  User,
  UserDocument,
  UserStatus,
} from '../../core/users/schemas/user.schema';
import { MailService } from '../../mail/mail.service';
import { AppNotificationsService } from '../../notifications/app-notifications.service';
import {
  PartnerPatientIntake,
  PartnerPatientIntakeDocument,
} from '../clinical/schemas/patient-intake.schema';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import { PartnerChargesService } from '../hospital/partner-charges.service';
import { PartnerPharmacySalesService } from '../hospital/partner-pharmacy-sales.service';
import { PartnerPrintsService } from '../hospital/partner-prints.service';
import {
  AdmissionDocument,
  PartnerAdmission,
} from '../hospital/schemas/admission.schema';
import {
  BillPaymentDocument,
  PartnerBillPayment,
} from '../hospital/schemas/bill-payment.schema';
import {
  Dispense,
  DispenseDocument,
} from '../hospital/schemas/dispense.schema';
import { PartnerLabCounterService } from '../lab/partner-lab-counter.service';
import {
  LabOrderDocument,
  PartnerLabOrder,
} from '../lab/schemas/lab-order.schema';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import { BillKind, BillLink, BillLinkDocument } from './bill-link.schema';

export const BILL_LINK_DAYS = 7;

const hash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const round2 = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) =>
  `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
/** Desk and family records carry a made-up address that can never receive mail. */
const realEmail = (e?: string | null) =>
  e && !/(\.invalid|@ayuva\.internal)$/i.test(e) ? e : null;

/** Who may share a paper: the same people who may print it. */
const MAY_SHARE: Record<BillKind, Perm[]> = {
  payment: [Perm.BILLING_VIEW],
  online: [Perm.BILLING_VIEW],
  pharmacy: [Perm.PHARMACY_DISPENSE],
  lab: [Perm.LAB_ORDERS_VIEW],
  admission: [Perm.WARDS_VIEW, Perm.BILLING_VIEW],
};

/** One bill in the few words a message needs. */
export interface BillFacts {
  /** "Receipt", "Pharmacy bill", "Final bill"… */
  label: string;
  number: string;
  patientName: string;
  patientId?: Types.ObjectId;
  /** Null when the paper itself takes no money (medicines put on the ward bill). */
  paid: number | null;
  due: number;
  refunded: number;
  date: Date;
}

/** Whose bills a support chat may touch: the patients it is about, or the partner who asked. */
export type BillScope =
  { patientIds: Types.ObjectId[] } | { providerId: Types.ObjectId };

/** One bill in the support desk's list. */
export interface BillRow {
  kind: BillKind;
  id: string;
  label: string;
  number: string;
  providerName: string;
  patientName: string;
  /** What was paid, or given back on a refund voucher; null when only the bill itself works it out. */
  amount: number | null;
  at: string;
}

/** The text a WhatsApp message starts with: facility, number, amount paid, link. */
export function billMessage(
  facility: string,
  b: Pick<BillFacts, 'label' | 'number' | 'paid' | 'due' | 'refunded'>,
  url: string,
): string {
  return [
    `*${facility}*`,
    `${b.label}: ${b.number}`,
    ...(b.paid !== null ? [`Amount paid: ${rupees(b.paid)}`] : []),
    ...(b.refunded > 0 ? [`Refunded: ${rupees(b.refunded)}`] : []),
    ...(b.due > 0 ? [`Balance due: ${rupees(b.due)}`] : []),
    '',
    `View or download the PDF: ${url}`,
    `The link works for ${BILL_LINK_DAYS} days.`,
  ].join('\n');
}

/**
 * Sends a bill or receipt to the patient: into their AYUVA app, by email, or
 * as a link for WhatsApp and other apps. Apart from the secure report links
 * on purpose: those carry clinical results and stay short and single-use.
 */
@Injectable()
export class PartnerBillShareService {
  private readonly logger = new Logger(PartnerBillShareService.name);

  constructor(
    @InjectModel(BillLink.name)
    private readonly linkModel: Model<BillLinkDocument>,
    @InjectModel(PartnerBillPayment.name)
    private readonly paymentModel: Model<BillPaymentDocument>,
    @InjectModel(Transaction.name)
    private readonly txModel: Model<TransactionDocument>,
    @InjectModel(Dispense.name)
    private readonly dispenseModel: Model<DispenseDocument>,
    @InjectModel(PartnerLabOrder.name)
    private readonly orderModel: Model<LabOrderDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(PartnerPatientIntake.name)
    private readonly intakeModel: Model<PartnerPatientIntakeDocument>,
    @InjectModel(FamilyAccess.name)
    private readonly accessModel: Model<FamilyAccessDocument>,
    private readonly prints: PartnerPrintsService,
    private readonly sales: PartnerPharmacySalesService,
    private readonly counter: PartnerLabCounterService,
    private readonly charges: PartnerChargesService,
    private readonly documents: PartnerDocumentsService,
    private readonly notifications: AppNotificationsService,
    private readonly mail: MailService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  /** A fresh link with its message, and where else this bill can go. */
  async share(actor: PartnerActor, kind: BillKind, id: string) {
    this.allow(actor, kind);
    const bill = await this.facts(actor, kind, id);
    const who = await this.recipient(actor.provider._id, bill.patientId);
    const { url, expiresAt } = await this.link(actor, kind, id);
    await this.log(actor, kind, id, bill, 'link');
    return {
      label: bill.label,
      number: bill.number,
      url,
      expiresAt: expiresAt.toISOString(),
      message: billMessage(actor.provider.name, bill, url),
      phone: who.phone,
      email: who.email,
      inApp: !!who.vaultId,
    };
  }

  /** The PDF goes into the patient's Medical Vault, and their family is told. */
  async toApp(actor: PartnerActor, kind: BillKind, id: string) {
    this.allow(actor, kind);
    const bill = await this.facts(actor, kind, id);
    const who = await this.recipient(actor.provider._id, bill.patientId);
    if (!who.vaultId)
      throw new BadRequestException(
        'This patient isn’t on the AYUVA app yet. Share the link or email it instead.',
      );
    const { buffer } = await this.pdf(actor, kind, id);
    const facility = actor.provider.name;
    const record = await this.documents.deliverToVault({
      patientId: who.vaultId,
      buffer,
      fileName: `${bill.label} ${bill.number} - ${facility}.pdf`,
      type: MedicalRecordType.BILL,
      providerName: facility,
      procedureType: `${bill.label} ${bill.number}`,
      recordDate: bill.date,
      tags: ['bill'],
      notification: {
        trigger: 'bill_available',
        title: `${bill.label} from ${facility}`,
        message: `${facility} added ${bill.label.toLowerCase()} ${bill.number} to your Medical Vault.`,
        lockScreenText: 'A new document is in your vault',
      },
    });
    const told = await Promise.all(
      who.familyIds.map((userId) =>
        this.notifications
          .create(userId, {
            trigger: 'family_bill_available',
            category: 'documents',
            title: `${bill.label} for ${bill.patientName}`,
            message: `${facility} added ${bill.label.toLowerCase()} ${bill.number} to ${bill.patientName}'s Medical Vault. Switch to their profile to open it.`,
            lockScreenText: 'A family member has a new document',
            // The record belongs to the other profile, so no direct link to it.
            actionRoute: '/records',
          })
          .then(
            () => true,
            (err: unknown) => {
              this.logger.error('Family bill notice failed', err as Error);
              return false;
            },
          ),
      ),
    );
    await this.log(actor, kind, id, bill, 'app');
    return { recordId: record.id, familyTold: told.filter(Boolean).length };
  }

  async byEmail(actor: PartnerActor, kind: BillKind, id: string, to?: string) {
    this.allow(actor, kind);
    const bill = await this.facts(actor, kind, id);
    const address =
      to ?? (await this.recipient(actor.provider._id, bill.patientId)).email;
    if (!address)
      throw new BadRequestException(
        'No email address on record: type the patient’s address',
      );
    // Without a mail provider the message is only logged: never call that sent.
    if (!this.mail.live && process.env.NODE_ENV === 'production')
      throw new ServiceUnavailableException(
        'Email isn’t set up on this server yet',
      );
    const { buffer, fileName } = await this.pdf(actor, kind, id);
    const facility = escapeHtml(actor.provider.name);
    const sent = await this.mail.sendMail(
      address,
      `${bill.label} ${bill.number} from ${actor.provider.name}`,
      `<p>Hello ${escapeHtml(bill.patientName)},</p>
       <p>Your ${escapeHtml(bill.label.toLowerCase())} <strong>${escapeHtml(bill.number)}</strong> from ${facility} is attached.</p>
       ${bill.paid !== null ? `<p>Amount paid: <strong>${rupees(bill.paid)}</strong></p>` : ''}
       ${bill.due > 0 ? `<p>Balance due: <strong>${rupees(bill.due)}</strong></p>` : ''}
       <p>For questions about this bill, please contact ${facility}.</p>`,
      [{ filename: fileName, content: buffer }],
    );
    if (!sent)
      throw new ServiceUnavailableException(
        'The email couldn’t be sent. Try again, or share the link.',
      );
    await this.log(actor, kind, id, bill, 'email');
    return { sentTo: address };
  }

  // ── AYUVA's support desk ────────────────────────────────────────────────

  /** The newest bills in a support chat's scope, or the ones with this number. */
  async billsFor(
    scope: BillScope,
    opts: { number?: string; limit?: number } = {},
  ): Promise<BillRow[]> {
    const limit = opts.limit ?? 6;
    const who =
      'providerId' in scope
        ? { providerId: scope.providerId }
        : { patientId: { $in: scope.patientIds } };
    const wanted = opts.number?.trim();
    const exact = wanted && {
      $regex: `^${escapeRegExp(wanted)}$`,
      $options: 'i',
    };
    const numbered = (...fields: string[]) =>
      exact ? { $or: fields.map((f) => ({ [f]: exact })) } : {};
    // "AYV-1A2B3C4D" is the end of the payment's own id.
    const online = /^AYV-([0-9a-f]{8})$/i.exec(wanted ?? '')?.[1];

    const [payments, transactions, dispenses, orders, admissions] =
      await Promise.all([
        this.paymentModel
          .find({
            ...who,
            voidedAt: null,
            ...numbered('receiptNo', 'invoiceNo'),
          })
          .sort({ receivedAt: -1 })
          .limit(limit * 2)
          .lean()
          .exec(),
        wanted && !online
          ? []
          : this.txModel
              .find({
                ...who,
                status: {
                  $nin: [TransactionStatus.PENDING, TransactionStatus.FAILED],
                },
                ...(online && {
                  $expr: {
                    $regexMatch: {
                      input: { $toString: '$_id' },
                      regex: `${online.toLowerCase()}$`,
                    },
                  },
                }),
              })
              .sort({ createdAt: -1 })
              .limit(limit)
              .lean()
              .exec(),
        this.dispenseModel
          .find({
            ...who,
            billedTo: 'counter',
            ...numbered('dispenseNo', 'receiptNo'),
          })
          .sort({ createdAt: -1 })
          .limit(limit)
          .lean()
          .exec(),
        this.orderModel
          .find({
            ...who,
            'payment.status': 'paid',
            ...numbered('orderNo', 'payment.receiptNo'),
          })
          .select(
            'orderNo patientId patientName providerId payment total createdAt',
          )
          .sort({ createdAt: -1 })
          .limit(limit)
          .lean()
          .exec(),
        this.admissionModel
          .find({ ...who, ...numbered('admissionNo') })
          .select(
            'admissionNo patientId patientName providerId dischargedAt createdAt',
          )
          .sort({ createdAt: -1 })
          .limit(wanted ? limit : 2)
          .lean()
          .exec(),
      ]);

    const names = new Map(
      (
        await this.providerModel
          .find({
            _id: {
              $in: [
                ...payments,
                ...transactions,
                ...dispenses,
                ...orders,
                ...admissions,
              ].map((b) => b.providerId),
            },
          })
          .select('name')
          .lean()
          .exec()
      ).map((p) => [p._id.toString(), p.name]),
    );
    const payers = new Map(
      transactions.length
        ? (
            await this.userModel
              .find({ _id: { $in: transactions.map((t) => t.patientId) } })
              .select('fullName')
              .lean()
              .exec()
          ).map((u) => [u._id.toString(), u.fullName])
        : [],
    );
    const at = (d?: Date) => (d ?? new Date(0)).toISOString();
    const provider = (id: Types.ObjectId) =>
      names.get(id.toString()) ?? 'Unknown organisation';
    // A pharmacy sale makes a receipt too: list the itemised bill, not both.
    const sold = new Set(dispenses.map((d) => d.receiptId?.toString()));

    const rows: BillRow[] = [
      ...payments
        .filter((p) => !sold.has(p._id.toString()))
        .map((p) => ({
          kind: 'payment' as const,
          id: p._id.toString(),
          label: p.refunded > 0 ? 'Refund voucher' : 'Receipt',
          number: p.invoiceNo ?? p.receiptNo,
          providerName: provider(p.providerId),
          patientName: p.patientName,
          amount: p.refunded || p.total,
          at: at(p.receivedAt),
        })),
      ...transactions.map((t) => ({
        kind: 'online' as const,
        id: t._id.toString(),
        label: t.refundAmount ? 'Refund voucher' : 'Receipt',
        number: `AYV-${t._id.toString().slice(-8).toUpperCase()}`,
        providerName: provider(t.providerId),
        patientName: payers.get(t.patientId.toString()) ?? 'Patient',
        amount: t.refundAmount || t.amount,
        at: at(t.paidAt ?? t.createdAt),
      })),
      ...dispenses.map((d) => ({
        kind: 'pharmacy' as const,
        id: d._id.toString(),
        label: 'Pharmacy bill',
        number: d.dispenseNo,
        providerName: provider(d.providerId),
        patientName: d.patientName,
        amount: d.amount,
        at: at(d.createdAt),
      })),
      ...orders.map((o) => ({
        kind: 'lab' as const,
        id: o._id.toString(),
        label: 'Lab receipt',
        number: o.payment?.receiptNo ?? o.orderNo,
        providerName: provider(o.providerId),
        patientName: o.patientName,
        amount: o.total,
        at: at(o.payment?.paidAt ?? o.createdAt),
      })),
      ...admissions.map((a) => ({
        kind: 'admission' as const,
        id: a._id.toString(),
        label: a.dischargedAt ? 'Final bill' : 'Interim bill',
        number: a.admissionNo,
        providerName: provider(a.providerId),
        patientName: a.patientName,
        amount: null,
        at: at(a.dischargedAt ?? a.createdAt),
      })),
    ];
    return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }

  /** The same 7-day link the desk makes, for a bill inside the support chat's scope. */
  async shareForSupport(
    scope: BillScope,
    kind: BillKind,
    id: string,
    byName: string,
  ) {
    const bill = await this.owner(kind, id);
    const inScope =
      bill &&
      ('providerId' in scope
        ? scope.providerId.equals(bill.providerId)
        : scope.patientIds.some((p) => bill.patientId?.equals(p)));
    const provider = inScope
      ? await this.providerModel.findById(bill.providerId).exec()
      : null;
    if (!provider) throw new NotFoundException('Bill not found');
    const actor = {
      provider,
      permissions: MAY_SHARE[kind],
      member: { fullName: byName },
    } as unknown as PartnerActor;
    const facts = await this.facts(actor, kind, id);
    const who = await this.recipient(provider._id, facts.patientId);
    const { url, expiresAt } = await this.link(actor, kind, id);
    return {
      label: facts.label,
      number: facts.number,
      providerName: provider.name,
      url,
      expiresAt: expiresAt.toISOString(),
      message: billMessage(provider.name, facts, url),
      phone: who.phone,
    };
  }

  private async owner(
    kind: BillKind,
    id: string,
  ): Promise<{
    providerId: Types.ObjectId;
    patientId?: Types.ObjectId;
  } | null> {
    const model = {
      payment: this.paymentModel,
      online: this.txModel,
      pharmacy: this.dispenseModel,
      lab: this.orderModel,
      admission: this.admissionModel,
    }[kind] as unknown as Model<{
      providerId: Types.ObjectId;
      patientId?: Types.ObjectId;
    }>;
    return model.findById(id).select('providerId patientId').lean().exec();
  }

  private async link(actor: PartnerActor, kind: BillKind, id: string) {
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + BILL_LINK_DAYS * 86_400_000);
    await this.linkModel.create({
      providerId: actor.provider._id,
      kind,
      targetId: new Types.ObjectId(id),
      tokenHash: hash(token),
      expiresAt,
      createdByName: actor.member.fullName,
    });
    return {
      url: `${this.config.get<string>('frontend.url') ?? ''}/b/${token}`,
      expiresAt,
    };
  }

  // ── The page a link opens ───────────────────────────────────────────────

  /** What the page shows first. Counts nothing: WhatsApp's own preview calls it too. */
  async open(token: string) {
    const { link, actor } = await this.resolve(token);
    const bill = await this.facts(actor, link.kind, link.targetId.toString());
    return {
      label: bill.label,
      number: bill.number,
      providerName: actor.provider.name,
      expiresAt: link.expiresAt.toISOString(),
    };
  }

  async file(token: string) {
    const { link, actor } = await this.resolve(token);
    const id = link.targetId.toString();
    // A receipt voided since the link was sent must not pass for a valid one.
    await this.facts(actor, link.kind, id);
    const out = await this.pdf(actor, link.kind, id);
    await this.linkModel
      .updateOne(
        { _id: link._id },
        { $inc: { views: 1 }, $set: { lastViewedAt: new Date() } },
      )
      .exec();
    return out;
  }

  private async resolve(token: string) {
    const link = await this.linkModel
      .findOne({ tokenHash: hash(token) })
      .exec();
    if (!link) throw new NotFoundException('This link isn’t valid');
    const provider = await this.providerModel.findById(link.providerId).exec();
    if (!provider) throw new NotFoundException('This link isn’t valid');
    if (link.expiresAt.getTime() <= Date.now())
      throw new GoneException(
        `This link has expired. Ask ${provider.name} for a new one.`,
      );
    // Reads this one paper, for this one organisation; nobody is signed in.
    const actor = {
      provider,
      permissions: MAY_SHARE[link.kind],
    } as unknown as PartnerActor;
    return { link, actor };
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private allow(actor: PartnerActor, kind: BillKind) {
    if (!actor.permissions.some((p) => MAY_SHARE[kind].includes(p)))
      throw new ForbiddenException('Your role can’t share this bill');
  }

  private pdf(
    actor: PartnerActor,
    kind: BillKind,
    id: string,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    switch (kind) {
      case 'payment':
        return this.prints.receipt(actor, id);
      case 'online':
        return this.prints.onlineReceipt(actor, id);
      case 'pharmacy':
        return this.sales.billPdf(actor, id);
      case 'lab':
        return this.counter.slip(actor, id);
      case 'admission':
        return this.charges.billPdf(actor, id);
    }
  }

  private async facts(
    actor: PartnerActor,
    kind: BillKind,
    id: string,
  ): Promise<BillFacts> {
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Bill not found');
    const mine = { _id: id, providerId: actor.provider._id };
    const missing = () => new NotFoundException('Bill not found');
    switch (kind) {
      case 'payment': {
        const p = await this.paymentModel.findOne(mine).exec();
        if (!p) throw missing();
        if (p.voidedAt)
          throw new BadRequestException('This receipt was cancelled');
        return {
          label: p.refunded > 0 ? 'Refund voucher' : 'Receipt',
          number: p.invoiceNo ?? p.receiptNo,
          patientName: p.patientName,
          patientId: p.patientId,
          paid: p.total,
          due: 0,
          refunded: p.refunded,
          date: p.receivedAt,
        };
      }
      case 'online': {
        const t = await this.txModel.findOne(mine).exec();
        if (!t) throw missing();
        if (
          t.status === TransactionStatus.PENDING ||
          t.status === TransactionStatus.FAILED
        )
          throw new BadRequestException('This payment didn’t go through');
        const user = await this.userModel
          .findById(t.patientId)
          .select('fullName')
          .lean()
          .exec();
        return {
          label: t.refundAmount ? 'Refund voucher' : 'Receipt',
          number: `AYV-${t.id.slice(-8).toUpperCase()}`,
          patientName: user?.fullName ?? 'Patient',
          patientId: t.patientId,
          paid: t.amount,
          due: 0,
          refunded: t.refundAmount ?? 0,
          date: t.paidAt ?? t.createdAt ?? new Date(),
        };
      }
      case 'pharmacy': {
        const d = await this.dispenseModel.findOne(mine).exec();
        if (!d) throw missing();
        const receipt = d.receiptId
          ? await this.paymentModel
              .findOne({ _id: d.receiptId, providerId: actor.provider._id })
              .exec()
          : null;
        if (receipt?.voidedAt)
          throw new BadRequestException('This receipt was cancelled');
        const atCounter = d.billedTo === 'counter';
        return {
          label: 'Pharmacy bill',
          number: d.dispenseNo,
          patientName: d.patientName,
          patientId: d.patientId,
          paid: atCounter ? (receipt?.total ?? d.amount) : null,
          due: 0,
          refunded: receipt?.refunded ?? 0,
          date: d.createdAt ?? new Date(),
        };
      }
      case 'lab': {
        const o = await this.orderModel.findOne(mine).exec();
        if (!o) throw missing();
        const status = o.payment?.status ?? 'unpaid';
        return {
          label: status === 'paid' ? 'Lab receipt' : 'Lab bill',
          number: o.payment?.receiptNo ?? o.orderNo,
          patientName: o.patientName,
          patientId: o.patientId,
          paid: status === 'paid' ? o.total : 0,
          due: status === 'unpaid' ? o.total : 0,
          refunded: 0,
          date: o.payment?.paidAt ?? o.createdAt ?? new Date(),
        };
      }
      case 'admission': {
        const a = await this.admissionModel.findOne(mine).exec();
        if (!a) throw missing();
        const s = await this.charges.bill(actor, id);
        return {
          label: a.dischargedAt ? 'Final bill' : 'Interim bill',
          number: a.admissionNo,
          patientName: a.patientName,
          patientId: a.patientId,
          paid: s.paid,
          due: round2(s.patientDue),
          refunded: 0,
          date: a.dischargedAt ?? new Date(),
        };
      }
    }
  }

  /**
   * Where a patient's papers go. A family profile's phone and email are the
   * guardian's; a desk record has only what the desk wrote down, and no app.
   */
  private async recipient(providerId: Types.ObjectId, id?: Types.ObjectId) {
    const none = {
      vaultId: null as string | null,
      phone: null as string | null,
      email: null as string | null,
      familyIds: [] as string[],
    };
    if (!id) return none;
    const select =
      'phone email managedBy managedByProviderId mergedIntoId status';
    const load = (userId: Types.ObjectId) =>
      this.userModel.findById(userId).select(select).lean().exec();
    let user = await load(id);
    if (user?.mergedIntoId) user = await load(user.mergedIntoId);
    if (!user) return none;
    const intake = await this.intakeModel
      .findOne({ providerId, patientId: id })
      .select('phone')
      .lean()
      .exec();
    if (user.managedByProviderId)
      return { ...none, phone: intake?.phone ?? null };
    if (user.status !== UserStatus.ACTIVE) return none;
    const guardian = user.managedBy ? await load(user.managedBy) : null;
    const holder = guardian ?? user;
    const access = await this.accessModel
      .find({ profileId: user._id })
      .select('userId')
      .lean()
      .exec();
    return {
      vaultId: user._id.toString(),
      phone: holder.phone ?? intake?.phone ?? null,
      email: realEmail(holder.email),
      familyIds: [
        ...new Set([
          ...(guardian ? [guardian._id.toString()] : []),
          ...access.map((x) => x.userId.toString()),
        ]),
      ],
    };
  }

  private log(
    actor: PartnerActor,
    kind: BillKind,
    id: string,
    bill: BillFacts,
    channel: 'link' | 'app' | 'email',
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_BILL_SHARED,
      targetType: 'Bill',
      targetId: id,
      metadata: {
        providerId: actor.provider.id,
        label: `${bill.label} ${bill.number}`,
        kind,
        channel,
      },
      ipAddress: actor.ip,
    });
  }
}
