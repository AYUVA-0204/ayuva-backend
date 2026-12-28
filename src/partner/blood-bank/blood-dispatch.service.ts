import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { LiveBus } from '../../common/live/live-bus.service';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { COMPONENT_LABEL } from './blood-rules';
import { BloodRequestsService } from './blood-requests.service';
import { BloodStockService } from './blood-stock.service';
import { PayInvoiceDto } from './dto/blood-bank.dto';
import { withNextNo } from './numbering';
import {
  AssignedBag,
  BloodInvoice,
  BloodInvoiceDocument,
  BloodRequestDocument,
} from './schemas/blood-bank.schema';

/** Bags sent to other hospitals, and the invoices for them. */
@Injectable()
export class BloodDispatchService {
  constructor(
    @InjectModel(BloodInvoice.name)
    private readonly invoiceModel: Model<BloodInvoiceDocument>,
    private readonly stock: BloodStockService,
    private readonly requests: BloodRequestsService,
    private readonly documents: PartnerDocumentsService,
    private readonly live: LiveBus,
    private readonly audit: AuditLogService,
  ) {}

  /** Sends every bag assigned so far, and invoices them when prices are set. */
  async dispatch(actor: PartnerActor, requestId: string, handedTo?: string) {
    const r = await this.external(actor, requestId);
    const sent: AssignedBag[] = [];
    let latest = r;
    for (const b of r.bags.filter((x) => x.status === 'reserved')) {
      const unit = await this.stock.moveStatus(
        b.unitId,
        'reserved',
        'dispatched',
        `Sent to ${r.hospital!.name} (${r.requestNo})`,
        actor,
        { requestId: r._id },
      );
      // Expired or released since the screen was opened: it stays here.
      if (!unit) continue;
      latest =
        (await this.requests.setBag(r._id, b.unitId, 'reserved', 'dispatched', {
          issuedAt: new Date(),
          issuedByName: actor.member.fullName,
          ...(handedTo && { handedTo }),
        })) ?? latest;
      sent.push(b);
    }
    if (!sent.length)
      throw new BadRequestException(
        'No usable bags are assigned to this request yet',
      );
    await this.record(
      actor,
      r.id,
      'BloodRequest',
      `${r.requestNo}: ${sent.map((b) => b.bagNo).join(', ')} sent to ${r.hospital!.name}`,
    );
    const invoice = await this.create(actor, latest, sent, handedTo);
    return {
      request: await this.requests.settle(actor, latest),
      invoice: invoice && this.out(invoice),
      note: invoice
        ? null
        : 'No prices are set in Blood Bank Settings, so no invoice was made',
    };
  }

  /** The invoice for sent bags that aren't on one: prices came later, or it was voided. */
  async invoiceLater(actor: PartnerActor, requestId: string) {
    const r = await this.external(actor, requestId);
    const done = await this.invoiceModel
      .find({ requestId: r._id, voidedAt: { $exists: false } })
      .select('bagNos')
      .lean()
      .exec();
    const billed = new Set(done.flatMap((i) => i.bagNos));
    const left = r.bags.filter(
      (b) => b.status === 'dispatched' && !billed.has(b.bagNo),
    );
    if (!left.length)
      throw new ConflictException('Every bag sent is already on an invoice');
    const invoice = await this.create(actor, r, left);
    if (!invoice)
      throw new BadRequestException(
        'Set the prices in Blood Bank Settings first',
      );
    return this.out(invoice);
  }

  async list(actor: PartnerActor) {
    const rows = await this.invoiceModel
      .find({ providerId: actor.provider._id })
      .sort({ createdAt: -1 })
      .limit(300)
      .exec();
    return rows.map((i) => this.out(i));
  }

  async pay(actor: PartnerActor, id: string, dto: PayInvoiceDto) {
    return this.change(actor, id, 'paid', {
      payment: {
        at: new Date(),
        method: dto.method,
        reference: dto.reference || undefined,
        byName: actor.member.fullName,
      },
    });
  }

  async void(actor: PartnerActor, id: string, reason: string) {
    return this.change(actor, id, `voided: ${reason}`, {
      voidedAt: new Date(),
      voidedByName: actor.member.fullName,
      voidReason: reason,
    });
  }

  async pdf(actor: PartnerActor, id: string) {
    const i = await this.load(actor, id);
    const settings = await this.stock.settings(actor.provider._id);
    return {
      buffer: this.documents.bloodInvoicePdf(
        i,
        actor.provider,
        await this.documents.brand(actor.provider),
        settings.licenceNo,
      ),
      fileName: `${i.invoiceNo}.pdf`,
    };
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async create(
    actor: PartnerActor,
    r: BloodRequestDocument,
    bags: AssignedBag[],
    handedTo?: string,
  ): Promise<BloodInvoiceDocument | null> {
    const settings = await this.stock.settings(actor.provider._id);
    const price = this.stock.priceOf(settings, r.component);
    const matched = bags.filter((b) => b.crossMatched).length;
    const lines = [
      ...bags.map((b) => ({
        name: `${COMPONENT_LABEL[r.component]} ${b.group}, bag ${b.bagNo}`,
        amount: price,
      })),
      {
        name: `Cross-match x ${matched}`,
        amount: settings.crossMatchFee * matched,
      },
    ].filter((l) => l.amount > 0);
    if (!lines.length) return null;
    const invoice = await withNextNo(
      this.invoiceModel,
      actor.provider._id,
      'BBI',
      (invoiceNo) =>
        this.invoiceModel.create({
          providerId: actor.provider._id,
          invoiceNo,
          requestId: r._id,
          requestNo: r.requestNo,
          hospital: r.hospital,
          patientRef: r.patientName,
          bagNos: bags.map((b) => b.bagNo),
          lines,
          total: lines.reduce((n, l) => n + l.amount, 0),
          issuedByName: actor.member.fullName,
          handedTo: handedTo || undefined,
        }),
    );
    await this.record(
      actor,
      invoice.id,
      'BloodInvoice',
      `${invoice.invoiceNo} to ${r.hospital!.name}`,
    );
    this.live.publish(actor.provider._id, 'billing');
    return invoice;
  }

  private async external(actor: PartnerActor, id: string) {
    const r = Types.ObjectId.isValid(id)
      ? await this.requests.byId(actor.provider._id, new Types.ObjectId(id))
      : null;
    if (!r) throw new NotFoundException('Blood request not found');
    if (r.source !== 'external' || !r.hospital)
      throw new BadRequestException(
        "This patient is in the hospital: the bags go on the patient's bill",
      );
    return r;
  }

  /** One step an invoice takes once: paid, or voided. */
  private async change(
    actor: PartnerActor,
    id: string,
    what: string,
    set: Partial<BloodInvoice>,
  ) {
    const i = await this.load(actor, id);
    const saved = await this.invoiceModel
      .findOneAndUpdate(
        {
          _id: i._id,
          voidedAt: { $exists: false },
          ...(set.payment && { payment: { $exists: false } }),
        },
        { $set: set },
        { returnDocument: 'after' },
      )
      .exec();
    if (!saved)
      throw new ConflictException(
        `${i.invoiceNo} is already ${i.voidedAt ? 'voided' : 'paid'}`,
      );
    await this.record(actor, id, 'BloodInvoice', `${i.invoiceNo} ${what}`);
    this.live.publish(actor.provider._id, 'blood', 'billing');
    return this.out(saved);
  }

  private async load(actor: PartnerActor, id: string) {
    const i = Types.ObjectId.isValid(id)
      ? await this.invoiceModel
          .findOne({ _id: id, providerId: actor.provider._id })
          .exec()
      : null;
    if (!i) throw new NotFoundException('Invoice not found');
    return i;
  }

  private out(i: BloodInvoiceDocument) {
    return {
      id: i.id,
      invoiceNo: i.invoiceNo,
      requestId: i.requestId.toString(),
      requestNo: i.requestNo,
      hospitalName: i.hospital.name,
      patientRef: i.patientRef || null,
      bagNos: i.bagNos,
      lines: i.lines.map((l) => ({ name: l.name, amount: l.amount })),
      total: i.total,
      createdAt: i.createdAt?.toISOString() ?? '',
      payment: i.payment
        ? {
            at: i.payment.at.toISOString(),
            method: i.payment.method,
            reference: i.payment.reference ?? null,
            byName: i.payment.byName ?? null,
          }
        : null,
      voided: i.voidedAt
        ? {
            at: i.voidedAt.toISOString(),
            byName: i.voidedByName ?? null,
            reason: i.voidReason ?? null,
          }
        : null,
    };
  }

  private record(
    actor: PartnerActor,
    targetId: string,
    targetType: string,
    label: string,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_BLOOD_BANK,
      targetType,
      targetId,
      metadata: { providerId: actor.provider.id, label },
      ipAddress: actor.ip,
    });
  }
}
