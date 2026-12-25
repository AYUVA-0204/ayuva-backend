import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditAction } from '../audit-log/schemas/audit-log.schema';
import { AdminAccessService } from '../auth/services/admin-access.service';
import { canUseAdminModule } from '../common/admin-modules';
import { LiveBus } from '../common/live/live-bus.service';
import {
  FamilyAccess,
  FamilyAccessDocument,
} from '../core/family/schemas/family-access.schema';
import type { ProviderDocument } from '../core/providers/schemas/provider.schema';
import {
  User,
  UserDocument,
  UserRole,
  UserStatus,
} from '../core/users/schemas/user.schema';
import { AppNotificationsService } from '../notifications/app-notifications.service';
import { MAX_TEXT, type OpenTicketDto } from './dto/support.dto';
import {
  SupportTicket,
  SupportTicketDocument,
  type TicketSource,
} from './schemas/support-ticket.schema';
import { regionOf } from '../common/utils/region';
import { dangerIn, openingNote, topicOf, urgentIn } from './support-rules';

/** Who is asking for help, and from where. */
export interface Asker {
  userId: string;
  source: TicketSource;
  /** Partner Portal: their name, job and organisation. */
  name?: string;
  role?: string;
  provider?: ProviderDocument;
  ip?: string;
}

/** Longest a chat may get: past this, a new one is easier for everyone. */
export const MAX_MESSAGES = 500;
const CLOSED = 'This chat is closed. Start a new one if you still need help.';

export const firstNameOf = (name?: string | null) =>
  name
    ?.trim()
    .replace(/^(?:dr|mr|mrs|ms)\.?\s+/i, '')
    .split(/\s+/)[0] || 'AYUVA';

/** What the person who asked sees: never who else is involved, or the desk's notes. */
export function askerView(t: SupportTicketDocument) {
  return {
    id: t.id,
    ticketNo: t.ticketNo,
    status: t.status,
    topic: t.topic,
    danger: t.danger,
    region: t.region ?? null,
    openedAt: (t.createdAt ?? t.lastMessageAt).toISOString(),
    agentName: t.assignedName ? firstNameOf(t.assignedName) : null,
    closedBy: t.closedBy ?? null,
    unread: t.unreadForUser,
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
      name: m.from === 'agent' ? firstNameOf(m.byName) : null,
    })),
  };
}

/** The asking side of live support: open a chat with the team, write, read, close. */
@Injectable()
export class SupportTicketsService {
  private readonly logger = new Logger(SupportTicketsService.name);

  constructor(
    @InjectModel(SupportTicket.name)
    private readonly tickets: Model<SupportTicketDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(FamilyAccess.name)
    private readonly familyAccess: Model<FamilyAccessDocument>,
    private readonly notifications: AppNotificationsService,
    private readonly adminAccess: AdminAccessService,
    private readonly live: LiveBus,
    private readonly audit: AuditLogService,
  ) {}

  async open(asker: Asker, dto: OpenTicketDto) {
    const already = await this.openTicketOf(asker);
    if (already) return this.addTo(already, asker, dto);

    const user = await this.users
      .findById(asker.userId)
      .select('fullName country phone timezone')
      .lean()
      .exec();
    if (!user) throw new NotFoundException('Account not found');
    const about = dto.aboutId
      ? await this.familyMember(asker.userId, dto.aboutId)
      : null;

    const transcript = dto.transcript
      .map((l) => ({
        from: l.from,
        text: l.text.trim(),
        at: l.at ? new Date(l.at) : undefined,
      }))
      .filter((l) => l.text);
    const asked = transcript
      .filter((l) => l.from === 'user')
      .map((l) => l.text);
    const danger = asked.some(dangerIn);
    const place = asker.provider;
    const region = regionOf({
      country: user.country,
      phone: user.phone ?? place?.phone,
      timezone: user.timezone,
      address: place?.locations?.[0]?.address,
    });
    const now = new Date();
    const fields = {
      source: asker.source,
      userId: new Types.ObjectId(asker.userId),
      personName: asker.name ?? user.fullName,
      personRole: asker.role,
      providerId: place?._id,
      providerName: place?.name,
      aboutId: about?._id,
      aboutName: about?.fullName,
      region: region ?? undefined,
      reason: dto.reason,
      topic:
        dto.reason === 'asked' ? topicOf([...asked].reverse()) : dto.reason,
      danger,
      urgent: danger || asked.some(urgentIn),
      subject: (asked.at(-1) ?? 'Asked to talk to a person').slice(0, 200),
      screen: dto.screen,
      status: 'waiting' as const,
      open: true as const,
      transcript,
      messages: [
        {
          _id: new Types.ObjectId(),
          from: 'system' as const,
          text: openingNote({ reason: dto.reason, danger }, region),
          at: now,
        },
      ],
      awaitingSince: now,
      lastMessageAt: now,
      unreadForDesk: 1,
    };

    const ticket = await this.create(asker, fields);
    if (!ticket) return askerView((await this.openTicketOf(asker))!);

    await this.audit.record({
      actorId: asker.userId,
      action: AuditAction.SUPPORT_TICKET_OPENED,
      targetType: 'SupportTicket',
      targetId: ticket.id,
      metadata: {
        ticketNo: ticket.ticketNo,
        source: ticket.source,
        topic: ticket.topic,
        urgent: ticket.urgent,
        ...(place && { providerId: place.id }),
        reason: `Chat handed over by the help bot (${dto.reason})`,
      },
      ipAddress: asker.ip,
    });
    this.live.support({ ticketId: ticket.id, change: 'new' });
    void this.tellTheDesk(ticket);
    return askerView(ticket);
  }

  /** Handed over again while a chat is open: what they just asked joins it. */
  private async addTo(
    chat: SupportTicketDocument,
    asker: Asker,
    dto: OpenTicketDto,
  ) {
    const lastOf = (lines: { from: string; text: string }[]) =>
      lines.findLast((l) => l.from === 'user')?.text.trim();
    const asked = lastOf(dto.transcript);
    // The same request sent twice brings nothing new.
    const known = lastOf([...chat.transcript, ...chat.messages]);
    return asked && asked !== known
      ? this.send(asker, chat.id, asked.slice(0, MAX_TEXT))
      : askerView(chat);
  }

  /** The chat to show when the help screen opens: the open one, or one closed while they were away. */
  async current(asker: Asker) {
    const ticket =
      (await this.openTicketOf(asker)) ??
      (await this.tickets
        .findOne({
          ...this.mine(asker),
          status: 'resolved',
          unreadForUser: { $gt: 0 },
        })
        .sort({ resolvedAt: -1 })
        .exec());
    return { ticket: ticket ? askerView(ticket) : null };
  }

  async get(asker: Asker, id: string) {
    return askerView(await this.find(asker, id));
  }

  async send(asker: Asker, id: string, text: string) {
    await this.find(asker, id);
    const now = new Date();
    const updated = await this.tickets
      .findOneAndUpdate(
        {
          _id: id,
          open: true,
          [`messages.${MAX_MESSAGES - 1}`]: { $exists: false },
        },
        [
          {
            $set: {
              messages: {
                $concatArrays: [
                  '$messages',
                  [
                    {
                      _id: new Types.ObjectId(),
                      from: 'user',
                      // A literal: message text may start with "$".
                      text: { $literal: text },
                      at: now,
                    },
                  ],
                ],
              },
              lastMessageAt: now,
              // They have been waiting since their first unanswered message.
              awaitingSince: { $ifNull: ['$awaitingSince', now] },
              unreadForDesk: { $add: ['$unreadForDesk', 1] },
              unreadForUser: 0,
              danger: { $or: ['$danger', dangerIn(text)] },
              urgent: { $or: ['$urgent', urgentIn(text)] },
              updatedAt: now,
            },
          },
        ],
        { new: true, updatePipeline: true },
      )
      .exec();
    if (!updated) {
      const t = await this.find(asker, id);
      if (!t.open) throw new ConflictException(CLOSED);
      throw new BadRequestException(
        'This chat has become very long. Please close it and start a new one.',
      );
    }
    this.changed(updated, 'message');
    return askerView(updated);
  }

  async seen(asker: Asker, id: string) {
    const t = await this.find(asker, id);
    if (t.unreadForUser) {
      await this.tickets
        .updateOne({ _id: t._id }, { $set: { unreadForUser: 0 } })
        .exec();
      await this.notifications.markTriggersRead(asker.userId, [
        asker.source === 'portal' ? 'partner_support_reply' : 'support_reply',
      ]);
    }
    return { ok: true };
  }

  /** They no longer need help. */
  async close(asker: Asker, id: string) {
    const before = await this.find(asker, id);
    const now = new Date();
    const t = await this.tickets
      .findOneAndUpdate(
        { _id: before._id, open: true },
        {
          $set: {
            status: 'resolved',
            closedBy: 'user',
            resolvedAt: now,
            resolution: `Closed by ${firstNameOf(before.personName)}`,
            lastMessageAt: now,
            unreadForUser: 0,
          },
          $unset: { open: 1, awaitingSince: 1 },
          $push: {
            messages: {
              _id: new Types.ObjectId(),
              from: 'system',
              text: `${firstNameOf(before.personName)} closed this chat.`,
              at: now,
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!t) return askerView(await this.find(asker, id));
    await this.audit.record({
      actorId: asker.userId,
      action: AuditAction.SUPPORT_TICKET_CLOSED,
      targetType: 'SupportTicket',
      targetId: t.id,
      metadata: {
        ticketNo: t.ticketNo,
        ...(t.providerId && { providerId: t.providerId.toString() }),
        reason: 'Closed by the person who asked',
      },
      ipAddress: asker.ip,
    });
    this.changed(t, 'state');
    return askerView(t);
  }

  /** Deleted accounts keep no words here: the chat goes, the bare ticket stays for the counts. */
  @Cron('20 21 * * *')
  async forgetDeletedAccounts(): Promise<number> {
    const ids = await this.tickets.distinct('userId', {
      personName: { $ne: 'Deleted user' },
    });
    const gone = await this.users
      .find({
        _id: { $in: ids },
        status: UserStatus.DEACTIVATED,
        email: /^deleted\+/,
      })
      .select('_id')
      .lean()
      .exec();
    if (!gone.length) return 0;
    const res = await this.tickets
      .updateMany(
        { userId: { $in: gone.map((u) => u._id) } },
        {
          $set: {
            personName: 'Deleted user',
            subject: 'Deleted account',
            transcript: [],
            messages: [],
            status: 'resolved',
          },
          $unset: { open: 1, awaitingSince: 1, aboutId: 1, aboutName: 1 },
        },
      )
      .exec();
    return res.modifiedCount;
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private mine(asker: Asker) {
    return {
      userId: new Types.ObjectId(asker.userId),
      source: asker.source,
      // A member who moved to another organisation starts afresh there.
      ...(asker.provider && { providerId: asker.provider._id }),
    };
  }

  private openTicketOf(asker: Asker) {
    return this.tickets.findOne({ ...this.mine(asker), open: true }).exec();
  }

  private async find(asker: Asker, id: string): Promise<SupportTicketDocument> {
    const t = Types.ObjectId.isValid(id)
      ? await this.tickets.findOne({ _id: id, ...this.mine(asker) }).exec()
      : null;
    if (!t) throw new NotFoundException('Chat not found');
    return t;
  }

  /** The family member on screen, if this account really looks after them. */
  private async familyMember(userId: string, aboutId: string) {
    if (aboutId === userId) return null;
    const member = await this.users
      .findById(aboutId)
      .select('fullName managedBy')
      .lean()
      .exec();
    if (!member) return null;
    if (member.managedBy?.toString() === userId) return member;
    const shared = await this.familyAccess.exists({
      profileId: member._id,
      userId: new Types.ObjectId(userId),
    });
    return shared ? member : null;
  }

  /** Saves under the next SUP number; null when this person's other tap got there first. */
  private async create(
    asker: Asker,
    fields: Record<string, unknown>,
  ): Promise<SupportTicketDocument | null> {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const last = await this.tickets
        .findOne()
        .sort({ seq: -1 })
        .select('seq')
        .lean()
        .exec();
      const seq = (last?.seq ?? 0) + 1;
      try {
        return await this.tickets.create({
          ...fields,
          seq,
          ticketNo: `SUP-${String(seq).padStart(4, '0')}`,
        });
      } catch (err) {
        if ((err as { code?: number }).code !== 11000) throw err;
        if (await this.openTicketOf(asker)) return null;
      }
    }
    throw new ConflictException('Too many chats at once. Please try again.');
  }

  private changed(t: SupportTicketDocument, change: 'message' | 'state') {
    this.live.support({ ticketId: t.id, change });
    // Their other open screens follow too.
    if (t.source === 'portal') this.live.publish(t.providerId, 'support');
    else
      this.live.toPatient(t.userId.toString(), {
        t: 'support',
        ticketId: t.id,
        status: t.status,
      });
  }

  /** In the bell of every admin who can open the Operations Desk. No names: the desk shows those. */
  private async tellTheDesk(t: SupportTicketDocument): Promise<void> {
    try {
      const admins = await this.users
        .find({ role: UserRole.ADMIN, status: UserStatus.ACTIVE })
        .select('email')
        .exec();
      const about = {
        billing: 'a bill or payment',
        vault: 'a document',
        booking: 'a visit',
        account: 'their account',
        other: 'something the assistant couldn’t answer',
      }[t.topic];
      const from =
        t.source === 'portal' ? 'A partner' : 'Someone using the app';
      for (const admin of admins) {
        const access = await this.adminAccess.resolve(admin);
        if (
          !access.active ||
          !canUseAdminModule(access.permissions, 'operations')
        )
          continue;
        await this.notifications.create(admin.id, {
          trigger: 'support_ticket_opened',
          title: `${t.urgent ? 'Urgent: ' : ''}${t.ticketNo} is waiting`,
          message: `${from} needs help with ${about}.`,
          lockScreenText: 'A support chat is waiting',
          actionLabel: 'Open chat',
          actionRoute: '/admin/operations',
          actionParams: { tab: 'support', ticket: t.id },
        });
      }
    } catch (err) {
      this.logger.error('Support notice failed', err as Error);
    }
  }
}
