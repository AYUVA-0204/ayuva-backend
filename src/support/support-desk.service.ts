import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AdminPaymentsService } from '../admin/payments/admin-payments.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditAction } from '../audit-log/schemas/audit-log.schema';
import type { AdminActor } from '../common/admin-actor';
import { canUseAdminModule } from '../common/admin-modules';
import { LiveBus } from '../common/live/live-bus.service';
import { IST_TIME_ZONE } from '../common/utils/ist-calendar';
import { isSlotInPast } from '../common/utils/slot-time.util';
import {
  Appointment,
  AppointmentDocument,
  AppointmentStatus,
} from '../core/appointments/schemas/appointment.schema';
import {
  Transaction,
  TransactionDocument,
  TransactionStatus,
} from '../core/payments/schemas/transaction.schema';
import {
  AppointmentSlot,
  AppointmentSlotDocument,
} from '../core/providers/schemas/appointment-slot.schema';
import {
  Provider,
  ProviderDocument,
} from '../core/providers/schemas/provider.schema';
import {
  MedicalRecord,
  MedicalRecordDocument,
  RecordStatusEnhanced,
  recordTitle,
} from '../core/records/schemas/medical-record.schema';
import { User, UserDocument } from '../core/users/schemas/user.schema';
import { AppNotificationsService } from '../notifications/app-notifications.service';
import { WHATSAPP_SENDER } from '../notifications/sms/whatsapp-sender';
import type { WhatsAppSender } from '../notifications/sms/whatsapp-sender';
import { UserPushService } from '../notifications/user-push.service';
import {
  PartnerBillShareService,
  type BillRow,
  type BillScope,
} from '../partner/billshare/partner-bill-share.service';
import type {
  QueueQueryDto,
  SendReceiptDto,
  SupportRefundDto,
} from './dto/support.dto';
import {
  SupportTicket,
  SupportTicketDocument,
} from './schemas/support-ticket.schema';
import {
  maskEmail,
  maskPhone,
  suggestReplies,
  type ReplyFacts,
} from './support-rules';
import { firstNameOf, MAX_MESSAGES } from './support-tickets.service';

/** Open chats listed at once; far more than a team answers in a day. */
const MAX_OPEN = 300;
const MAX_RESOLVED = 100;

const day = (d?: Date) =>
  d
    ? d.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: IST_TIME_ZONE,
      })
    : '';
const money = (n: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(n);

const UPCOMING = [
  AppointmentStatus.REQUESTED,
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.RESCHEDULED,
];
const PAYMENT_STATE: Record<
  TransactionStatus,
  'paid' | 'pending' | 'failed' | 'refunded'
> = {
  [TransactionStatus.SUCCESSFUL]: 'paid',
  [TransactionStatus.PENDING]: 'pending',
  [TransactionStatus.FAILED]: 'failed',
  [TransactionStatus.REFUNDED]: 'refunded',
  [TransactionStatus.PARTIALLY_REFUNDED]: 'refunded',
};

/**
 * The Operations Desk's side of live support: the queue, taking a chat over
 * from the bot, answering, closing, and the shortcuts beside it. Contact
 * details stay masked and documents are listed by kind only: opening one asks
 * for a reason in Medical Records, and the patient can see that it was opened.
 */
@Injectable()
export class SupportDeskService {
  private readonly logger = new Logger(SupportDeskService.name);

  constructor(
    @InjectModel(SupportTicket.name)
    private readonly tickets: Model<SupportTicketDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Provider.name)
    private readonly providers: Model<ProviderDocument>,
    @InjectModel(MedicalRecord.name)
    private readonly records: Model<MedicalRecordDocument>,
    @InjectModel(Appointment.name)
    private readonly appointments: Model<AppointmentDocument>,
    @InjectModel(AppointmentSlot.name)
    private readonly slots: Model<AppointmentSlotDocument>,
    @InjectModel(Transaction.name)
    private readonly transactions: Model<TransactionDocument>,
    private readonly bills: PartnerBillShareService,
    private readonly payments: AdminPaymentsService,
    private readonly notifications: AppNotificationsService,
    private readonly push: UserPushService,
    @Inject(WHATSAPP_SENDER) private readonly whatsapp: WhatsAppSender,
    private readonly live: LiveBus,
    private readonly audit: AuditLogService,
  ) {}

  // ── The queue ───────────────────────────────────────────────────────────

  async queue(agent: AdminActor, q: QueueQueryDto) {
    const resolved = q.state === 'resolved';
    const rows = await this.tickets
      .find(resolved ? { status: 'resolved' } : { open: true })
      .select({ transcript: 0, messages: { $slice: -1 } })
      .sort(resolved ? { resolvedAt: -1 } : { lastMessageAt: -1 })
      .limit(resolved ? MAX_RESOLVED : MAX_OPEN)
      .exec();
    const inRegion = q.region
      ? rows.filter((t) => t.region === q.region)
      : rows;
    const queues = {
      all: inRegion,
      urgent: inRegion.filter((t) => t.urgent),
      billing: inRegion.filter(
        (t) => t.topic === 'billing' || t.topic === 'vault',
      ),
      partner: inRegion.filter((t) => t.source === 'portal'),
    };
    const shown = queues[q.queue ?? 'all'];
    // Urgent first, then whoever has waited longest for an answer.
    if (!resolved)
      shown.sort(
        (a, b) =>
          Number(b.urgent) - Number(a.urgent) ||
          Number(!!b.awaitingSince) - Number(!!a.awaitingSince) ||
          (a.awaitingSince && b.awaitingSince
            ? a.awaitingSince.getTime() - b.awaitingSince.getTime()
            : b.lastMessageAt.getTime() - a.lastMessageAt.getTime()),
      );
    return {
      items: shown.map((t) => this.row(agent, t)),
      counts: {
        all: queues.all.length,
        urgent: queues.urgent.length,
        billing: queues.billing.length,
        partner: queues.partner.length,
        waiting: queues.all.filter((t) => t.status === 'waiting').length,
      },
    };
  }

  async detail(agent: AdminActor, id: string) {
    const t = await this.find(id);
    // Who at AYUVA read this chat goes on record, once each.
    const first = await this.tickets
      .updateOne(
        { _id: t._id, viewedBy: { $ne: new Types.ObjectId(agent.id) } },
        { $push: { viewedBy: new Types.ObjectId(agent.id) } },
      )
      .exec();
    if (first.modifiedCount)
      await this.log(agent, t, AuditAction.SUPPORT_TICKET_VIEW, {
        reason: 'Opened the support chat',
      });
    return this.view(agent, t);
  }

  /** The agent on this chat has it on screen. */
  async seen(agent: AdminActor, id: string) {
    await this.tickets
      .updateOne(
        { _id: id, assignedTo: new Types.ObjectId(agent.id) },
        { $set: { unreadForDesk: 0 } },
      )
      .exec();
    return { ok: true };
  }

  // ── The conversation ────────────────────────────────────────────────────

  async takeOver(agent: AdminActor, id: string) {
    const before = await this.find(id);
    this.assertOpen(before);
    if (before.assignedTo?.toString() === agent.id)
      return this.view(agent, before);
    const name = await this.agentName(agent);
    const now = new Date();
    const t = await this.tickets
      .findOneAndUpdate(
        // Nobody else picked it up in the meantime.
        {
          _id: before._id,
          open: true,
          assignedTo: before.assignedTo ?? null,
        },
        {
          $set: {
            status: 'live',
            assignedTo: new Types.ObjectId(agent.id),
            assignedName: name,
            takenOverAt: now,
            lastMessageAt: now,
            unreadForDesk: 0,
          },
          $push: {
            messages: systemLine(
              `${firstNameOf(name)} from AYUVA support has joined the chat.`,
              now,
            ),
          },
          $inc: { unreadForUser: 1 },
        },
        { new: true },
      )
      .exec();
    if (!t)
      throw new ConflictException(
        'Someone else has just taken this chat. Refresh to see who.',
      );
    await this.log(agent, t, AuditAction.SUPPORT_TICKET_TAKEN, {
      reason: before.assignedName
        ? `Took the chat over from ${before.assignedName}`
        : 'Took the chat over from the help bot',
    });
    await this.tellAsker(t, before.unreadForUser === 0, 'joined');
    return this.view(agent, t);
  }

  async reply(agent: AdminActor, id: string, text: string) {
    const t = await this.write(agent, await this.mine(agent, id), {
      from: 'agent',
      text,
    });
    return this.view(agent, t);
  }

  async resolve(agent: AdminActor, id: string, note: string) {
    const before = await this.find(id);
    this.assertOpen(before);
    if (before.assignedTo && before.assignedTo.toString() !== agent.id)
      throw new ConflictException(
        `${before.assignedName} is on this chat. Take it over first.`,
      );
    const name = await this.agentName(agent);
    const now = new Date();
    const t = await this.tickets
      .findOneAndUpdate(
        { _id: before._id, open: true },
        {
          $set: {
            status: 'resolved',
            closedBy: 'agent',
            resolution: note,
            resolvedAt: now,
            resolvedByName: name,
            lastMessageAt: now,
            unreadForDesk: 0,
          },
          $unset: { open: 1, awaitingSince: 1 },
          $push: {
            messages: systemLine(
              `${firstNameOf(name)} marked this as solved and closed the chat. If you still need help, just ask again.`,
              now,
            ),
          },
          $inc: { unreadForUser: 1 },
        },
        { new: true },
      )
      .exec();
    if (!t) throw new ConflictException('This chat is already closed');
    await this.log(agent, t, AuditAction.SUPPORT_TICKET_CLOSED, {
      reason: note,
    });
    await this.tellAsker(t, before.unreadForUser === 0, 'closed');
    return this.view(agent, t);
  }

  // ── Shortcuts ───────────────────────────────────────────────────────────

  /** Bills by their printed number, within what this chat is about. */
  async findBill(id: string, number: string): Promise<BillRow[]> {
    const t = await this.find(id);
    return this.bills.billsFor(await this.scope(t), { number });
  }

  /**
   * A 7-day link to one bill, to the patient's own WhatsApp. Sent from here
   * when WhatsApp is connected; otherwise the agent gets the message to send.
   */
  async sendReceipt(agent: AdminActor, id: string, dto: SendReceiptDto) {
    const t = await this.mine(agent, id);
    const name = await this.agentName(agent);
    const link = await this.bills.shareForSupport(
      await this.scope(t),
      dto.kind,
      dto.billId,
      `AYUVA support (${name})`,
    );
    const what = `${link.label} ${link.number} from ${link.providerName}`;
    const ending = maskPhone(link.phone)?.slice(-4);
    const sent =
      this.whatsapp.live && !!link.phone
        ? await this.whatsapp.send(
            link.phone,
            // Passes through Meta: nothing about whose bill it is, or for what.
            'AYUVA support: the receipt you asked for is ready. The link works for 7 days.',
            link.url,
          )
        : false;
    await this.log(
      agent,
      t,
      AuditAction.SUPPORT_RECEIPT_SENT,
      {
        reason: `${what}: 7-day link ${sent ? 'sent on WhatsApp' : 'made to send by hand'}`,
        label: `${link.label} ${link.number}`,
        kind: dto.kind,
        channel: sent ? 'whatsapp' : 'link',
      },
      { type: 'Bill', id: dto.billId },
    );
    const updated = sent
      ? await this.write(agent, t, {
          from: 'system',
          text: `${what} has been sent on WhatsApp to the number ending ${ending}. The link works for 7 days.`,
        })
      : t;
    return {
      sent,
      label: link.label,
      number: link.number,
      phoneEnding: ending ?? null,
      expiresAt: link.expiresAt,
      // Only what the agent needs to send it themselves.
      ...(!sent && {
        url: link.url,
        message: link.message,
        phone: link.phone,
        reason: !link.phone
          ? ('no_phone' as const)
          : this.whatsapp.live
            ? ('failed' as const)
            : ('not_connected' as const),
      }),
      ticket: await this.view(agent, updated),
    };
  }

  async refund(agent: AdminActor, id: string, dto: SupportRefundDto) {
    if (!canUseAdminModule(agent.perms, 'payments'))
      throw new ForbiddenException(
        'Your admin role does not include Payments, so it can’t refund',
      );
    const t = await this.mine(agent, id);
    const scope = await this.scope(t);
    const tx = await this.transactions
      .findOne({
        _id: dto.transactionId,
        ...('providerId' in scope
          ? { providerId: scope.providerId }
          : { patientId: { $in: scope.patientIds } }),
      })
      .lean()
      .exec();
    if (!tx) throw new NotFoundException('Payment not found');
    const before = tx.refundAmount ?? 0;
    const after = await this.payments.refund(dto.transactionId, {
      amount: dto.amount,
      reason: `${t.ticketNo}: ${dto.reason}`,
    });
    const amount = money((after.refundAmount ?? 0) - before, tx.currency);
    const provider = await this.providers
      .findById(tx.providerId)
      .select('name')
      .lean()
      .exec();
    await this.log(
      agent,
      t,
      AuditAction.ADMIN_PAYMENT_REFUND,
      { reason: dto.reason, amount, status: after.status },
      { type: 'Transaction', id: dto.transactionId },
    );
    const updated = await this.write(agent, t, {
      from: 'system',
      text: `A refund of ${amount} has been recorded for the payment to ${provider?.name ?? 'the provider'} on ${day(tx.paidAt ?? tx.createdAt)}.`,
    });
    return { refunded: amount, ticket: await this.view(agent, updated) };
  }

  // ── What the desk sees ──────────────────────────────────────────────────

  private row(agent: AdminActor, t: SupportTicketDocument) {
    const last = t.messages.at(-1);
    return {
      id: t.id,
      ticketNo: t.ticketNo,
      source: t.source,
      personName: t.personName,
      providerName: t.providerName ?? null,
      region: t.region ?? null,
      topic: t.topic,
      reason: t.reason,
      urgent: t.urgent,
      danger: t.danger,
      subject: t.subject,
      status: t.status,
      assignedName: t.assignedName ?? null,
      mine: t.assignedTo?.toString() === agent.id,
      awaitingSince: t.awaitingSince?.toISOString() ?? null,
      lastMessageAt: t.lastMessageAt.toISOString(),
      lastMessage:
        last && last.from !== 'system' ? last.text.slice(0, 120) : null,
      unread: t.unreadForDesk,
      openedAt: (t.createdAt ?? t.lastMessageAt).toISOString(),
      resolvedAt: t.resolvedAt?.toISOString() ?? null,
      closedBy: t.closedBy ?? null,
    };
  }

  private async view(agent: AdminActor, t: SupportTicketDocument) {
    const scope = await this.scope(t);
    const who =
      'providerId' in scope
        ? { providerId: scope.providerId }
        : { patientId: { $in: scope.patientIds } };
    const about = t.aboutId ?? t.userId;
    const [user, provider, documents, bills, payments, visit, earlier] =
      await Promise.all([
        this.users
          .findById(t.userId)
          .select('fullName email phone createdAt language')
          .lean()
          .exec(),
        t.providerId
          ? this.providers
              .findById(t.providerId)
              .select('name type status phone email lockedAt')
              .lean()
              .exec()
          : null,
        t.source === 'app'
          ? this.records
              .find({
                patientId: about,
                status: { $ne: RecordStatusEnhanced.ARCHIVED },
              })
              .select('type kind status recordDate uploadedAt providerName')
              .sort({ uploadedAt: -1 })
              .limit(6)
              .lean()
              .exec()
          : [],
        this.bills.billsFor(scope),
        this.transactions
          .find(who)
          .sort({ createdAt: -1 })
          .limit(5)
          .lean()
          .exec(),
        t.source === 'app' ? this.nextVisit(about) : null,
        this.tickets
          .find({
            _id: { $ne: t._id },
            ...(t.providerId
              ? { providerId: t.providerId }
              : { userId: t.userId }),
          })
          .select('ticketNo topic status createdAt lastMessageAt')
          .sort({ createdAt: -1 })
          .limit(5)
          .exec(),
      ]);
    const paidTo = new Map(
      payments.length
        ? (
            await this.providers
              .find({ _id: { $in: payments.map((p) => p.providerId) } })
              .select('name')
              .lean()
              .exec()
          ).map((p) => [p._id.toString(), p.name])
        : [],
    );
    const can = {
      inspect:
        canUseAdminModule(agent.perms, 'records') ||
        canUseAdminModule(agent.perms, 'reports'),
      reprocess: canUseAdminModule(agent.perms, 'records'),
      refund: canUseAdminModule(agent.perms, 'payments'),
    };
    const docs = documents.map((r) => ({
      id: r._id.toString(),
      // The kind of paper only: a test's name says what someone is being treated for.
      label: recordTitle({ type: r.type, kind: r.kind }),
      providerName: r.providerName ?? null,
      date: (r.recordDate ?? r.uploadedAt)?.toISOString() ?? null,
      unread: [
        RecordStatusEnhanced.NEEDS_REVIEW,
        RecordStatusEnhanced.FAILED,
      ].includes(r.status),
    }));
    const paid = payments.map((p) => ({
      id: p._id.toString(),
      amount: p.amount,
      currency: p.currency,
      providerName: paidTo.get(p.providerId.toString()) ?? null,
      at: (p.paidAt ?? p.createdAt)?.toISOString() ?? null,
      state: PAYMENT_STATE[p.status],
      refundable:
        p.status === TransactionStatus.SUCCESSFUL ||
        p.status === TransactionStatus.PARTIALLY_REFUNDED
          ? Math.round((p.amount - (p.refundAmount ?? 0)) * 100) / 100
          : 0,
      refunded: p.refundAmount ?? 0,
      refundedAt: p.refundedAt?.toISOString() ?? null,
    }));

    return {
      ...this.row(agent, t),
      transcript: t.transcript.map((l) => ({
        from: l.from,
        text: l.text,
        at: l.at?.toISOString() ?? null,
      })),
      messages: t.messages.map((m) => ({
        id: m._id.toString(),
        from: m.from,
        text: m.text,
        at: m.at.toISOString(),
        name: m.byName ?? null,
      })),
      screen: t.screen ?? null,
      resolution: t.resolution ?? null,
      resolvedByName: t.resolvedByName ?? null,
      person: {
        name: t.personName,
        role: t.personRole ?? null,
        aboutName: t.aboutName ?? null,
        phone: maskPhone(user?.phone),
        email: maskEmail(user?.email),
        since: user?.createdAt?.toISOString() ?? null,
      },
      organisation: provider && {
        id: provider._id.toString(),
        name: provider.name,
        type: provider.type,
        status: provider.status,
        locked: !!provider.lockedAt,
        phone: provider.phone ?? null,
        email: provider.email ?? null,
      },
      documents: docs,
      bills,
      payments: paid,
      visit,
      earlier: earlier.map((e) => ({
        id: e.id,
        ticketNo: e.ticketNo,
        topic: e.topic,
        status: e.status,
        at: (e.createdAt ?? e.lastMessageAt).toISOString(),
      })),
      can,
      suggestions: t.open
        ? suggestReplies(
            await this.facts(agent, t, { docs, paid, bills, visit }),
          )
        : [],
    };
  }

  private async facts(
    agent: AdminActor,
    t: SupportTicketDocument,
    known: {
      docs: { label: string; unread: boolean }[];
      paid: {
        amount: number;
        currency: string;
        providerName: string | null;
        at: string | null;
        state: 'paid' | 'pending' | 'failed' | 'refunded';
        refundedAt: string | null;
      }[];
      bills: BillRow[];
      visit: { with: string; when: string } | null;
    },
  ): Promise<ReplyFacts> {
    const spoken = t.messages.filter((m) => m.from !== 'system');
    const p = known.paid[0];
    return {
      firstName: firstNameOf(t.personName),
      agentName: firstNameOf(await this.agentName(agent)),
      topic: t.topic,
      danger: t.danger,
      region: t.region ?? null,
      source: t.source,
      greeted: spoken.some((m) => m.from === 'agent'),
      theirTurn: spoken.at(-1)?.from !== 'agent',
      documents: known.docs.map((d) => ({
        label: d.label.toLowerCase(),
        unread: d.unread,
      })),
      payment: p
        ? {
            amount: money(p.amount, p.currency),
            to: p.providerName ?? 'the provider',
            on: day(p.at ? new Date(p.at) : undefined),
            state: p.state,
            refundedOn: p.refundedAt ? day(new Date(p.refundedAt)) : undefined,
          }
        : null,
      hasReceipt: known.bills.length > 0,
      visit: known.visit,
    };
  }

  private async nextVisit(patientId: Types.ObjectId) {
    const booked = await this.appointments
      .find({ patientId, status: { $in: UPCOMING } })
      .select('slotId providerId assignedName')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean()
      .exec();
    if (!booked.length) return null;
    const slots = await this.slots
      .find({
        _id: { $in: booked.map((b) => b.slotId) },
        date: { $gte: new Date(Date.now() - 2 * 86_400_000) },
      })
      .sort({ date: 1, time: 1 })
      .lean()
      .exec();
    const slot = slots.find((s) => !isSlotInPast(s.date, s.time));
    const visit = booked.find((b) => slot && slot._id.equals(b.slotId));
    if (!slot || !visit) return null;
    const provider = await this.providers
      .findById(visit.providerId)
      .select('name')
      .lean()
      .exec();
    return {
      with: provider?.name ?? 'the provider',
      when: `${slot.date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}, ${slot.time}`,
    };
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private async find(id: string): Promise<SupportTicketDocument> {
    const t = Types.ObjectId.isValid(id)
      ? await this.tickets.findById(id).exec()
      : null;
    if (!t) throw new NotFoundException('Chat not found');
    return t;
  }

  private assertOpen(t: SupportTicketDocument) {
    if (!t.open) throw new ConflictException('This chat is already closed');
  }

  /** Writing, sending and refunding take a chat that is yours. */
  private async mine(
    agent: AdminActor,
    id: string,
  ): Promise<SupportTicketDocument> {
    const t = await this.find(id);
    this.assertOpen(t);
    if (t.assignedTo?.toString() !== agent.id)
      throw new ConflictException(
        t.assignedName
          ? `${t.assignedName} is on this chat. Take it over first.`
          : 'Take over the chat first',
      );
    return t;
  }

  private async write(
    agent: AdminActor,
    t: SupportTicketDocument,
    line: { from: 'agent' | 'system'; text: string },
  ): Promise<SupportTicketDocument> {
    const now = new Date();
    const updated = await this.tickets
      .findOneAndUpdate(
        {
          _id: t._id,
          open: true,
          assignedTo: new Types.ObjectId(agent.id),
          [`messages.${MAX_MESSAGES - 1}`]: { $exists: false },
        },
        {
          $push: {
            messages:
              line.from === 'system'
                ? systemLine(line.text, now)
                : {
                    _id: new Types.ObjectId(),
                    from: 'agent',
                    text: line.text,
                    at: now,
                    byId: new Types.ObjectId(agent.id),
                    byName: t.assignedName,
                  },
          },
          $set: { lastMessageAt: now, unreadForDesk: 0 },
          $unset: { awaitingSince: 1 },
          $inc: { unreadForUser: 1 },
        },
        { new: true },
      )
      .exec();
    if (!updated)
      throw new ConflictException(
        'This chat has changed: it was closed, taken over, or grew too long. Refresh to see it.',
      );
    await this.tellAsker(updated, t.unreadForUser === 0, 'message');
    return updated;
  }

  /** The people whose bills and payments belong to this chat. */
  private async scope(t: SupportTicketDocument): Promise<BillScope> {
    if (t.providerId) return { providerId: t.providerId };
    // Their own, their family profiles', and care moved over from a hospital's desk record.
    const others = await this.users
      .find({ $or: [{ managedBy: t.userId }, { mergedIntoId: t.userId }] })
      .select('_id')
      .limit(30)
      .lean()
      .exec();
    return {
      patientIds: [
        t.userId,
        ...(t.aboutId ? [t.aboutId] : []),
        ...others.map((o) => o._id),
      ],
    };
  }

  private async agentName(agent: AdminActor): Promise<string> {
    const u = await this.users
      .findById(agent.id)
      .select('fullName')
      .lean()
      .exec();
    return u?.fullName ?? 'AYUVA support';
  }

  /**
   * Their open chat updates at once; otherwise a push, and one line in their
   * notifications until they read it. Neither says what the chat is about.
   */
  private async tellAsker(
    t: SupportTicketDocument,
    firstUnread: boolean,
    what: 'joined' | 'message' | 'closed',
  ): Promise<void> {
    const ticketId = t.id;
    const userId = t.userId.toString();
    this.live.support({
      ticketId,
      change: what === 'message' ? 'message' : 'state',
    });
    const title =
      what === 'closed'
        ? 'Your support chat was closed'
        : 'AYUVA support replied';
    try {
      if (t.source === 'portal') {
        this.live.publish(t.providerId, 'support');
        if (firstUnread)
          await this.notifications.create(userId, {
            trigger: 'partner_support_reply',
            title,
            message: `${t.ticketNo}: open the help panel to read it.`,
            lockScreenText: title,
            actionLabel: 'Open chat',
            actionRoute: '/partner/dashboard',
            actionParams: { ticket: ticketId },
          });
        return;
      }
      this.live.toPatient(userId, {
        t: 'support',
        ticketId,
        status: t.status,
      });
      if (firstUnread)
        await this.notifications.create(userId, {
          trigger: 'support_reply',
          title,
          message: `${t.ticketNo}: open the chat to read it.`,
          lockScreenText: 'You have a message from AYUVA support',
          actionLabel: 'Open chat',
          actionRoute: '/chat',
          actionParams: { ticket: ticketId },
        });
      const prefs = await this.notifications.getPreferences(userId);
      if (prefs.push)
        await this.push.send(userId, {
          title: 'AYUVA',
          body: 'You have a message from AYUVA support',
          data: { type: 'app_notification', route: '/chat', ticket: ticketId },
        });
    } catch (err) {
      this.logger.error('Support reply notice failed', err as Error);
    }
  }

  private log(
    agent: AdminActor,
    t: SupportTicketDocument,
    action: AuditAction,
    metadata: Record<string, unknown>,
    target?: { type: string; id: string },
  ) {
    return this.audit.record({
      actorId: agent.id,
      action,
      targetType: target?.type ?? 'SupportTicket',
      targetId: target?.id ?? t.id,
      metadata: { ticketNo: t.ticketNo, ...metadata },
      ipAddress: agent.ip,
    });
  }
}

function systemLine(text: string, at: Date) {
  return { _id: new Types.ObjectId(), from: 'system' as const, text, at };
}
