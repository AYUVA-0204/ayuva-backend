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
import { PdfBuilder } from '../../common/pdf/simple-pdf';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { SaveB2BAccountDto } from './dto/lab.dto';
import {
  B2BKind,
  LabB2BAccount,
  LabB2BAccountDocument,
} from './schemas/b2b-account.schema';
import {
  LabOrderDocument,
  LabOrderStatus,
  PartnerLabOrder,
} from './schemas/lab-order.schema';

export const B2B_ACCOUNT_LIMIT = 500;

/** Month windows follow Indian time, like the lab's day sheets. */
const IST = '+05:30';
export function monthWindow(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const from = new Date(`${month}-01T00:00:00${IST}`);
  const next =
    m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const to = new Date(`${next}-01T00:00:00${IST}`);
  if (Number.isNaN(from.getTime()))
    throw new BadRequestException('Choose a month');
  return { from, to };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const inr = (n: number) =>
  `Rs. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDay = (d: Date) =>
  d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

/**
 * B2B accounts for a diagnostic centre: clinics, hospitals, doctors and
 * employers that send work on agreed terms. Orders tagged to an account are
 * priced at its discount when booked and listed on its monthly statement.
 */
@Injectable()
export class PartnerLabB2BService {
  constructor(
    @InjectModel(LabB2BAccount.name)
    private readonly accountModel: Model<LabB2BAccountDocument>,
    @InjectModel(PartnerLabOrder.name)
    private readonly orderModel: Model<LabOrderDocument>,
    private readonly audit: AuditLogService,
  ) {}

  /** Every account, with this month's order count and billed total. */
  async list(actor: PartnerActor) {
    const accounts = await this.accountModel
      .find({ providerId: actor.provider._id })
      .sort({ active: -1, name: 1 })
      .limit(B2B_ACCOUNT_LIMIT)
      .exec();
    const now = new Date();
    const { from, to } = monthWindow(
      now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7),
    );
    const month = await this.orderModel
      .aggregate<{ _id: Types.ObjectId; orders: number; billed: number }>([
        {
          $match: {
            providerId: actor.provider._id,
            b2bAccountId: { $in: accounts.map((a) => a._id) },
            status: { $ne: LabOrderStatus.CANCELLED },
            createdAt: { $gte: from, $lt: to },
          },
        },
        {
          $group: {
            _id: '$b2bAccountId',
            orders: { $sum: 1 },
            billed: { $sum: '$total' },
          },
        },
      ])
      .exec();
    const byId = new Map(month.map((m) => [m._id.toString(), m]));
    return accounts.map((a) => ({
      ...this.view(a),
      thisMonth: {
        orders: byId.get(a.id)?.orders ?? 0,
        billed: round2(byId.get(a.id)?.billed ?? 0),
      },
    }));
  }

  async create(actor: PartnerActor, dto: SaveB2BAccountDto) {
    const count = await this.accountModel.countDocuments({
      providerId: actor.provider._id,
    });
    if (count >= B2B_ACCOUNT_LIMIT)
      throw new BadRequestException(
        `A centre can have up to ${B2B_ACCOUNT_LIMIT} B2B accounts`,
      );
    try {
      const a = await this.accountModel.create({
        providerId: actor.provider._id,
        ...this.fields(dto),
      });
      await this.record(actor, a, 'created');
      return this.view(a);
    } catch (err) {
      throw this.duplicate(err);
    }
  }

  async update(actor: PartnerActor, id: string, dto: SaveB2BAccountDto) {
    const a = await this.own(actor, id);
    a.set(this.fields(dto));
    if (!dto.linkedProviderId) a.linkedProviderId = undefined;
    try {
      await a.save();
    } catch (err) {
      throw this.duplicate(err);
    }
    await this.record(actor, a, 'updated');
    return this.view(a);
  }

  /**
   * The month's orders billed to the account. Employers see how many tests,
   * not which ones: an employee's tests are their own business.
   */
  async statement(actor: PartnerActor, id: string, month: string) {
    const a = await this.own(actor, id);
    const { from, to } = monthWindow(month);
    const orders = await this.orderModel
      .find({
        providerId: actor.provider._id,
        b2bAccountId: a._id,
        status: { $ne: LabOrderStatus.CANCELLED },
        createdAt: { $gte: from, $lt: to },
      })
      .sort({ createdAt: 1 })
      .limit(5000)
      .exec();
    const showTests = a.kind !== 'corporate';
    const rows = orders.map((o) => {
      const gross = o.subtotal ?? o.items.reduce((s, i) => s + i.price, 0);
      return {
        orderId: o.id,
        orderNo: o.orderNo,
        date: (o.createdAt ?? new Date()).toISOString(),
        patientName: o.patientName,
        tests: showTests
          ? o.items.map((i) => i.name)
          : [`${o.items.length} test${o.items.length === 1 ? '' : 's'}`],
        gross: round2(gross),
        discount: round2(o.discountAmount ?? 0),
        gst: round2(o.gstAmount ?? 0),
        net: round2(o.total ?? gross),
        paid: o.payment?.status === 'paid',
        status: o.status,
      };
    });
    const sum = (k: 'gross' | 'discount' | 'gst' | 'net') =>
      round2(rows.reduce((s, r) => s + r[k], 0));
    const unpaid = round2(
      rows.filter((r) => !r.paid).reduce((s, r) => s + r.net, 0),
    );
    return {
      account: this.view(a),
      month,
      orders: rows,
      totals: {
        orders: rows.length,
        gross: sum('gross'),
        discount: sum('discount'),
        gst: sum('gst'),
        net: sum('net'),
        unpaid,
      },
    };
  }

  async statementPdf(actor: PartnerActor, id: string, month: string) {
    const s = await this.statement(actor, id, month);
    const a = s.account;
    const label = new Date(`${month}-01T00:00:00${IST}`).toLocaleDateString(
      'en-IN',
      { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' },
    );
    const pdf = new PdfBuilder({ title: `B2B statement ${a.name} ${month}` })
      .banner(`Monthly statement — ${label}`, actor.provider.name, a.name)
      .keyValues(
        [
          ['Account', a.name],
          ['Agreed discount', `${a.discountPct}%`],
          [
            'Contact',
            [a.contactName, a.phone, a.email].filter(Boolean).join(' · ') ||
              '—',
          ],
          ['GSTIN', a.gstin || '—'],
          ['Orders', String(s.totals.orders)],
          ['Amount due', inr(s.totals.unpaid)],
        ],
        2,
      )
      .heading('Orders');
    if (s.orders.length)
      pdf.table(
        [
          { header: 'Date', width: 0.13 },
          { header: 'Order', width: 0.16 },
          { header: 'Patient', width: 0.17 },
          { header: 'Tests', width: 0.24 },
          { header: 'Gross', width: 0.1, align: 'right' },
          { header: 'Disc.', width: 0.09, align: 'right' },
          { header: 'Net', width: 0.11, align: 'right' },
        ],
        s.orders.map((o) => [
          fmtDay(new Date(o.date)),
          o.orderNo,
          o.patientName,
          o.tests.join(', '),
          o.gross.toFixed(2),
          o.discount.toFixed(2),
          `${o.net.toFixed(2)}${o.paid ? '' : ' *'}`,
        ]),
        { size: 8.5 },
      );
    else pdf.text('No orders this month.', { size: 10 });
    pdf.heading('Totals', 11).keyValues(
      [
        ['Gross', inr(s.totals.gross)],
        ['Discount', inr(s.totals.discount)],
        ['GST', inr(s.totals.gst)],
        ['Net', inr(s.totals.net)],
        ['Already paid', inr(round2(s.totals.net - s.totals.unpaid))],
        ['Amount due', inr(s.totals.unpaid)],
      ],
      3,
    );
    if (s.orders.some((o) => !o.paid)) pdf.text('* Not yet paid.', { size: 9 });
    return {
      buffer: pdf
        .footer(
          'Confidential: patient information for the account holder only. Amounts in Indian rupees.',
        )
        .build(),
      fileName: `B2B statement ${a.name} ${month}.pdf`,
    };
  }

  private fields(dto: SaveB2BAccountDto) {
    return {
      name: dto.name.trim(),
      kind: (dto.kind ?? 'clinic') as B2BKind,
      contactName: dto.contactName?.trim() ?? '',
      phone: dto.phone?.trim() ?? '',
      email: dto.email?.trim() ?? '',
      gstin: dto.gstin?.trim().toUpperCase() ?? '',
      discountPct: round2(dto.discountPct),
      ...(dto.linkedProviderId && {
        linkedProviderId: new Types.ObjectId(dto.linkedProviderId),
      }),
      active: dto.active ?? true,
      notes: dto.notes?.trim() ?? '',
    };
  }

  private duplicate(err: unknown) {
    return (err as { code?: number }).code === 11000
      ? new ConflictException('There is already an account with this name')
      : err;
  }

  private async own(actor: PartnerActor, id: string) {
    const a = Types.ObjectId.isValid(id)
      ? await this.accountModel
          .findOne({ _id: id, providerId: actor.provider._id })
          .exec()
      : null;
    if (!a) throw new NotFoundException('Account not found');
    return a;
  }

  private record(actor: PartnerActor, a: LabB2BAccountDocument, what: string) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_LAB_ORDER_UPDATE,
      targetType: 'LabB2BAccount',
      targetId: a.id,
      metadata: {
        providerId: actor.provider.id,
        label: `B2B account ${a.name} ${what}`,
        discountPct: a.discountPct,
        active: a.active,
      },
      ipAddress: actor.ip,
    });
  }

  private view(a: LabB2BAccountDocument) {
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      contactName: a.contactName,
      phone: a.phone,
      email: a.email,
      gstin: a.gstin,
      discountPct: a.discountPct,
      linkedProviderId: a.linkedProviderId?.toString() ?? null,
      active: a.active,
      notes: a.notes,
    };
  }
}
