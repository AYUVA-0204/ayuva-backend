import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { LiveBus } from '../../common/live/live-bus.service';
import {
  CURRENT_CONSENT_VERSION,
  User,
  UserDocument,
  UserRole,
  UserStatus,
} from '../../core/users/schemas/user.schema';
import {
  Provider,
  ProviderDocument,
} from '../../core/providers/schemas/provider.schema';
import {
  Appointment,
  AppointmentDocument,
  AppointmentStatus,
} from '../../core/appointments/schemas/appointment.schema';
import {
  AppointmentSlot,
  AppointmentSlotDocument,
} from '../../core/providers/schemas/appointment-slot.schema';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { MailService } from '../../mail/mail.service';
import { AuthService } from '../../auth/auth.service';
import { AuthTokensResponseDto } from '../../auth/dto/auth-tokens-response.dto';
import { PartnerActor } from '../rbac/partner-perm.guard';
import {
  OrgType,
  Perm,
  StaffRole,
  assignableRoles,
  hasPerm,
  orgTypeOf,
  permissionsFor,
  roleLabel,
} from '../rbac/partner-permissions';
import {
  LabOrderDocument,
  LabOrderStatus,
  PartnerLabOrder,
} from '../lab/schemas/lab-order.schema';
import { dayKey } from '../hospital/clock';
import { HandoffTarget, spreadEvenly } from './handoff';
import { PartnerNotifierService } from '../notify/partner-notifier.service';
import { PartnerTrigger } from '../notify/partner-triggers';
import { AppNotificationsService } from '../../notifications/app-notifications.service';
import {
  MemberStatus,
  MemberSuspension,
  PartnerMember,
  PartnerMemberDocument,
  RegistrationReview,
} from './schemas/partner-member.schema';
import {
  AcceptInviteDto,
  DutyBlockDto,
  HandoffDto,
  InviteStaffDto,
  SavePreferenceDto,
  UpdateOwnStaffProfileDto,
  UpdateStaffDto,
} from './dto/staff.dto';
import { FreezeAccountDto } from '../security/dto/security.dto';
import { registrationStateOf } from './registration-status';
import { staffDepartment } from '../departments/partner-departments.service';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PREFERENCE_MAX_BYTES = 16 * 1024;

/** Lab reports not yet released, and visits still to happen, can pass to a colleague. */
const OPEN_LAB_STATUSES = [
  LabOrderStatus.ORDERED,
  LabOrderStatus.SAMPLE_COLLECTED,
  LabOrderStatus.PROCESSING,
  LabOrderStatus.REPORT_READY,
];
const OPEN_VISIT_STATUSES = [
  AppointmentStatus.REQUESTED,
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.RESCHEDULED,
];

/** Each block ends after it starts, and one person's shifts on a day never overlap (split shifts are fine). */
function assertValidRoster(blocks: DutyBlockDto[]) {
  const byDay = new Map<string, DutyBlockDto[]>();
  for (const b of blocks) {
    if (b.start >= b.end)
      throw new BadRequestException(
        `Duty block on ${b.day} must end after it starts`,
      );
    byDay.set(b.day, [...(byDay.get(b.day) ?? []), b]);
  }
  for (const [day, list] of byDay) {
    const sorted = [...list].sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const next = sorted[i]!;
      if (prev.end > next.start)
        throw new BadRequestException(
          `Shifts on ${day} overlap (${prev.start}–${prev.end} and ${next.start}–${next.end})`,
        );
    }
  }
}
/** Who sees patients: doctors, and the doctor who owns a clinic. */
const practises = (
  orgType: OrgType,
  m: Pick<PartnerMember, 'role' | 'isOwner'>,
) =>
  m.role === StaffRole.DOCTOR || (m.isOwner && orgType === OrgType.CLINIC);

/** Labs dispatch home collections to phlebotomists and technicians marked as field collectors. */
const FIELD_COLLECTOR_ROLES = [StaffRole.NURSE, StaffRole.TECHNICIAN];
function assertFieldCollector(orgType: OrgType, role: StaffRole) {
  if (orgType !== OrgType.DIAGNOSTIC)
    throw new BadRequestException(
      'Field collectors are for diagnostic centres',
    );
  if (!FIELD_COLLECTOR_ROLES.includes(role))
    throw new BadRequestException(
      'Only phlebotomists and technicians can be field collectors',
    );
}
// Placeholder consent until the invitee accepts the terms themselves; the
// ConsentGuard rejects it, and the account has no password until then anyway.
const PENDING_CONSENT_VERSION = 'invite-pending';

/** Staff Management & Practitioner Roster: the organisation's people, roles and duty hours. */
@Injectable()
export class PartnerStaffService {
  constructor(
    @InjectModel(PartnerMember.name)
    private readonly memberModel: Model<PartnerMemberDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(Appointment.name)
    private readonly appointmentModel: Model<AppointmentDocument>,
    @InjectModel(AppointmentSlot.name)
    private readonly slotModel: Model<AppointmentSlotDocument>,
    private readonly audit: AuditLogService,
    private readonly mail: MailService,
    private readonly auth: AuthService,
    private readonly notifier: PartnerNotifierService,
    private readonly config: ConfigService,
    private readonly notifications: AppNotificationsService,
    private readonly live: LiveBus,
    @InjectModel(PartnerLabOrder.name)
    private readonly labOrderModel: Model<LabOrderDocument>,
  ) {}

  async list(actor: PartnerActor) {
    const members = await this.memberModel
      .find({ providerId: actor.provider._id })
      .sort({ isOwner: -1, status: 1, fullName: 1 })
      .exec();
    const load = await this.workload(actor.provider._id);
    return {
      roles: assignableRoles(actor.orgType).map((r) => ({
        role: r,
        label: roleLabel(actor.orgType, r),
        permissions: permissionsFor(actor.orgType, r),
      })),
      departments: actor.provider.departments ?? [],
      members: members.map((m) => this.toResponse(m, actor, load.get(m.id))),
    };
  }

  async invite(actor: PartnerActor, dto: InviteStaffDto) {
    this.assertAssignable(actor, dto.role);
    // Hospitals route schedules, rosters and audits by wing, so everyone gets one.
    const department = dto.department?.trim()
      ? await staffDepartment(actor.provider, dto.department)
      : undefined;
    if (!department && actor.orgType === OrgType.HOSPITAL)
      throw new BadRequestException(
        'Choose a primary department for this staff member',
      );
    if (dto.fieldCollector) assertFieldCollector(actor.orgType, dto.role);
    const email = dto.email.trim().toLowerCase();
    if (await this.userModel.exists({ email })) {
      throw new ConflictException(
        'An Ayuva account already uses this email — staff need a dedicated work email',
      );
    }

    const user = await this.userModel.create({
      fullName: dto.fullName.trim(),
      email,
      role: UserRole.PARTNER,
      status: UserStatus.ACTIVE,
      consent: {
        termsAccepted: false,
        privacyAccepted: false,
        healthDataProcessingAccepted: false,
        version: PENDING_CONSENT_VERSION,
        acceptedAt: new Date(),
      },
    });
    const { token, hash } = this.newToken();
    let member: PartnerMemberDocument;
    try {
      member = await this.memberModel.create({
        providerId: actor.provider._id,
        userId: user._id,
        role: dto.role,
        status: MemberStatus.INVITED,
        fullName: dto.fullName.trim(),
        email,
        phone: dto.phone,
        title: dto.title,
        department,
        ...(dto.role === StaffRole.DOCTOR && {
          specialization: dto.specialization,
        }),
        registrationNumber: dto.registrationNumber,
        fieldCollector: dto.fieldCollector ?? false,
        inviteTokenHash: hash,
        inviteExpiresAt: new Date(Date.now() + INVITE_TTL_MS),
        invitedBy: new Types.ObjectId(actor.userId),
      });
    } catch (err) {
      await this.userModel.deleteOne({ _id: user._id });
      throw err;
    }
    if (this.resubmitRegistration(actor, member)) {
      await member.save();
      await this.alertRegistrationSubmitted(actor, member);
    }

    const inviteUrl = this.inviteUrl(token);
    await this.sendInviteEmail(
      member,
      actor.provider.name,
      actor.member.fullName,
      inviteUrl,
    );
    await this.record(actor, AuditAction.PARTNER_STAFF_INVITE, member, {
      role: dto.role,
      email,
      ...(member.fieldCollector && { fieldCollector: true }),
    });
    return { member: this.toResponse(member, actor), inviteUrl };
  }

  async update(actor: PartnerActor, id: string, dto: UpdateStaffDto) {
    const member = await this.getMember(actor, id);
    const changes: Record<string, unknown> = {};
    const previousRegistration = member.registrationNumber;

    if (dto.role !== undefined && dto.role !== member.role) {
      if (member.isOwner)
        throw new BadRequestException(
          "The organisation owner's role can't be changed",
        );
      this.assertAssignable(actor, dto.role);
      if (member.role === StaffRole.ADMIN)
        await this.assertAnotherAdmin(actor, member);
      changes.role = { from: member.role, to: dto.role };
      member.role = dto.role;
    }
    if (dto.department !== undefined) {
      const value = dto.department.trim();
      // An existing name not on the list (set before the list existed) can stay.
      const next = !value
        ? undefined
        : value === member.department
          ? value
          : await staffDepartment(actor.provider, value);
      if (!next && member.department && actor.orgType === OrgType.HOSPITAL)
        throw new BadRequestException(
          'Hospital staff need a primary department — choose another one instead of clearing it',
        );
      if (next !== member.department) changes.department = next ?? null;
      member.set('department', next);
    }
    for (const key of ['title', 'phone', 'registrationNumber'] as const) {
      if (dto[key] !== undefined) {
        const value = dto[key]?.trim() || undefined;
        if (value !== member[key]) changes[key] = value ?? null;
        member.set(key, value);
      }
    }
    // Someone moved to a role that doesn't see patients stops being found by it.
    const specialization = practises(actor.orgType, member)
      ? (dto.specialization ?? member.specialization) || undefined
      : undefined;
    if (specialization !== member.specialization) {
      changes.specialization = specialization ?? null;
      member.set('specialization', specialization);
    }
    if (dto.dutySchedule !== undefined) {
      assertValidRoster(dto.dutySchedule);
      member.dutySchedule = dto.dutySchedule;
      changes.dutySchedule = dto.dutySchedule.length;
    }
    if (dto.revenueSharePercent !== undefined) {
      const share = dto.revenueSharePercent ?? undefined;
      if (share !== member.revenueSharePercent)
        changes.revenueSharePercent = share ?? null;
      member.set('revenueSharePercent', share);
    }
    if (dto.consultationFee !== undefined) {
      const fee = dto.consultationFee ?? undefined;
      if (fee !== member.consultationFee) changes.consultationFee = fee ?? null;
      member.set('consultationFee', fee);
    }
    if (dto.fieldCollector) assertFieldCollector(actor.orgType, member.role);
    // A collector moved to a role that doesn't collect stops being one.
    const collects =
      (dto.fieldCollector ?? member.fieldCollector ?? false) &&
      FIELD_COLLECTOR_ROLES.includes(member.role);
    if (collects !== (member.fieldCollector ?? false)) {
      changes.fieldCollector = collects;
      member.fieldCollector = collects;
    }
    const submitted =
      member.registrationNumber !== previousRegistration &&
      this.resubmitRegistration(actor, member);
    // Phone stays on the member only — User.phone is unique and reserved for patient OTP sign-in.
    await member.save();
    await this.record(actor, AuditAction.PARTNER_STAFF_UPDATE, member, changes);
    if (submitted) await this.alertRegistrationSubmitted(actor, member);
    return this.toResponse(member, actor);
  }

  /**
   * Saves one feature's preferences for the signed-in member (e.g. their
   * imaging layouts). Not audited: it changes nothing anyone else sees.
   */
  async savePreference(actor: PartnerActor, dto: SavePreferenceDto) {
    const size = Buffer.byteLength(JSON.stringify(dto.value), 'utf8');
    if (size > PREFERENCE_MAX_BYTES)
      throw new BadRequestException(
        'That preference is too large to save (16 KB at most)',
      );
    const member = actor.member;
    member.preferences = {
      ...(member.preferences ?? {}),
      [dto.key]: dto.value,
    };
    member.markModified('preferences');
    await member.save();
    return { preferences: member.preferences };
  }

  async updateOwnProfile(actor: PartnerActor, dto: UpdateOwnStaffProfileDto) {
    const member = actor.member;
    const previousRegistration = member.registrationNumber;
    for (const key of ['title', 'phone', 'registrationNumber'] as const) {
      if (dto[key] !== undefined)
        member.set(key, dto[key]?.trim() || undefined);
    }
    if (dto.dutySchedule !== undefined) {
      assertValidRoster(dto.dutySchedule);
      member.dutySchedule = dto.dutySchedule;
    }
    const submitted =
      member.registrationNumber !== previousRegistration &&
      this.resubmitRegistration(actor, member);
    await member.save();
    if (dto.dutySchedule !== undefined || submitted) {
      await this.record(actor, AuditAction.PARTNER_STAFF_UPDATE, member, {
        self: true,
        ...(dto.dutySchedule !== undefined && {
          dutySchedule: dto.dutySchedule.length,
        }),
        ...(submitted && { registrationNumber: member.registrationNumber }),
      });
    }
    if (submitted) await this.alertRegistrationSubmitted(actor, member);
    return this.toResponse(member, actor);
  }

  async suspend(actor: PartnerActor, id: string) {
    const member = await this.getMember(actor, id);
    await this.suspendMember(actor, member, { source: 'staff' });
    await this.record(actor, AuditAction.PARTNER_STAFF_SUSPEND, member, {
      suspended: true,
    });
    return this.toResponse(member, actor);
  }

  /**
   * Security & Logs "Freeze account": an administrator who spots suspicious
   * activity (e.g. bulk downloads at night) pauses that login at once. Every
   * portal request re-checks membership, and the deactivated login can't
   * refresh its tokens, so access stops immediately. Logs stay intact.
   */
  async freeze(actor: PartnerActor, dto: FreezeAccountDto) {
    const member = await this.memberModel.findOne({
      providerId: actor.provider._id,
      userId: new Types.ObjectId(dto.userId),
    });
    if (!member)
      throw new NotFoundException("That login isn't part of your organisation");
    const reason = dto.reason.trim();
    await this.suspendMember(actor, member, {
      source: 'security_log',
      reason,
      activityId: dto.activityId,
    });
    await this.record(actor, AuditAction.PARTNER_STAFF_FREEZE, member, {
      reason,
      activityId: dto.activityId,
    });
    return this.toResponse(member, actor);
  }

  /** On-duty check-in / check-out: members set their own, administrators can correct anyone's. */
  async setDuty(actor: PartnerActor, id: string | null, onDuty: boolean) {
    const member = id ? await this.getMember(actor, id) : actor.member;
    if (member.status !== MemberStatus.ACTIVE)
      throw new BadRequestException(
        'Only an active member can change duty status',
      );
    if (member.onDuty !== onDuty) {
      member.onDuty = onDuty;
      member.dutyStatusAt = new Date();
      await member.save();
      await this.record(actor, AuditAction.PARTNER_STAFF_DUTY, member, {
        onDuty,
        self: !id,
      });
    }
    return this.toResponse(member, actor);
  }

  /** What would be left behind if this person went off duty, and who could take it. */
  async handoffPreview(actor: PartnerActor, id: string) {
    const member = await this.getMember(actor, id);
    const [work, onDuty] = await Promise.all([
      this.openWork(actor, member),
      this.onDutyColleagues(actor, member),
    ]);
    const lab = await this.labTargets(actor, onDuty);
    const visits = await this.visitTargets(actor, onDuty);
    const ids = new Set([...lab, ...visits].map((t) => t.id));
    return {
      labOrders: work.orders.length,
      visits: work.visits.length,
      candidates: onDuty
        .filter((m) => ids.has(m.id))
        .map((m) => ({
          id: m.id,
          fullName: m.fullName,
          roleLabel: roleLabel(actor.orgType, m.role),
          department: m.department ?? null,
          canTakeLab: lab.some((t) => t.id === m.id),
          canTakeVisits: visits.some((t) => t.id === m.id),
        })),
    };
  }

  /**
   * Passes someone's unreleased lab reports and today's remaining visits to
   * colleagues on duty: one named person, or shared to keep everyone level.
   */
  async handoff(actor: PartnerActor, id: string, dto: HandoffDto) {
    const member = await this.getMember(actor, id);
    if (dto.toMemberId === member.id)
      throw new BadRequestException('Choose someone else to take this work');
    const [work, onDuty] = await Promise.all([
      this.openWork(actor, member),
      this.onDutyColleagues(actor, member),
    ]);
    if (dto.toMemberId && !onDuty.some((m) => m.id === dto.toMemberId))
      throw new BadRequestException('That person is not on duty right now');
    const pick = (targets: HandoffTarget[]) =>
      dto.toMemberId
        ? targets.filter((t) => t.id === dto.toMemberId)
        : targets;
    const labShares = spreadEvenly(
      work.orders,
      pick(await this.labTargets(actor, onDuty)),
    );
    const visitShares = spreadEvenly(
      work.visits,
      pick(await this.visitTargets(actor, onDuty)),
    );

    const now = new Date();
    for (const { target, items } of labShares) {
      await this.labOrderModel.bulkWrite(
        items.map((o) => ({
          updateOne: {
            filter: { _id: o._id },
            update: {
              $set: {
                technicianMemberId: new Types.ObjectId(target.id),
                technicianName: target.name,
              },
              $push: {
                statusHistory: {
                  at: now,
                  status: o.status,
                  byName: actor.member.fullName,
                  note: `Handed over from ${member.fullName} to ${target.name}`,
                },
              },
            },
          },
        })),
      );
    }
    for (const { target, items } of visitShares) {
      await this.appointmentModel.updateMany(
        { _id: { $in: items.map((v) => v._id) } },
        {
          $set: {
            assignedMemberId: new Types.ObjectId(target.id),
            assignedName: target.name,
          },
        },
      );
    }

    const movedLab = labShares.reduce((n, s) => n + s.items.length, 0);
    const movedVisits = visitShares.reduce((n, s) => n + s.items.length, 0);
    await this.tellRecipients(onDuty, member, labShares, visitShares);
    if (movedLab || movedVisits) {
      const names = [
        ...new Set([...labShares, ...visitShares].map((s) => s.target.name)),
      ];
      await this.record(actor, AuditAction.PARTNER_STAFF_DUTY, member, {
        handoff: { labOrders: movedLab, visits: movedVisits, to: names },
        change: `Handed over ${movedLab} lab report(s) and ${movedVisits} visit(s) to ${names.join(', ')}`,
      });
    }
    return {
      moved: { labOrders: movedLab, visits: movedVisits },
      left: {
        labOrders: work.orders.length - movedLab,
        visits: work.visits.length - movedVisits,
      },
    };
  }

  private async openWork(actor: PartnerActor, member: PartnerMemberDocument) {
    const providerId = actor.provider._id;
    const orders =
      actor.orgType === OrgType.DIAGNOSTIC
        ? await this.labOrderModel
            .find({
              providerId,
              technicianMemberId: member._id,
              status: { $in: OPEN_LAB_STATUSES },
            })
            .select('_id status')
            .lean()
            .exec()
        : [];
    // Slot dates are stored as the local day at UTC midnight.
    const today = new Date(`${dayKey(new Date())}T00:00:00.000Z`);
    const slots = await this.slotModel
      .find({
        providerId,
        date: { $gte: today, $lt: new Date(today.getTime() + 86_400_000) },
      })
      .select('_id')
      .lean()
      .exec();
    const visits = await this.appointmentModel
      .find({
        providerId,
        assignedMemberId: member._id,
        slotId: { $in: slots.map((s) => s._id) },
        status: { $in: OPEN_VISIT_STATUSES },
      })
      .select('_id')
      .lean()
      .exec();
    return { orders, visits };
  }

  private onDutyColleagues(actor: PartnerActor, member: PartnerMemberDocument) {
    return this.memberModel
      .find({
        providerId: actor.provider._id,
        status: MemberStatus.ACTIVE,
        onDuty: true,
        _id: { $ne: member._id },
      })
      .exec();
  }

  private async labTargets(
    actor: PartnerActor,
    onDuty: PartnerMemberDocument[],
  ): Promise<HandoffTarget[]> {
    if (actor.orgType !== OrgType.DIAGNOSTIC) return [];
    const able = onDuty.filter((m) =>
      hasPerm(actor.orgType, m.role, Perm.LAB_REPORTS_DRAFT),
    );
    const counts = await this.labOrderModel.aggregate<{
      _id: Types.ObjectId;
      n: number;
    }>([
      {
        $match: {
          providerId: actor.provider._id,
          technicianMemberId: { $in: able.map((m) => m._id) },
          status: { $in: OPEN_LAB_STATUSES },
        },
      },
      { $group: { _id: '$technicianMemberId', n: { $sum: 1 } } },
    ]);
    return this.asTargets(able, counts);
  }

  private async visitTargets(
    actor: PartnerActor,
    onDuty: PartnerMemberDocument[],
  ): Promise<HandoffTarget[]> {
    const able = onDuty.filter((m) => m.role === StaffRole.DOCTOR);
    const counts = await this.appointmentModel.aggregate<{
      _id: Types.ObjectId;
      n: number;
    }>([
      {
        $match: {
          providerId: actor.provider._id,
          assignedMemberId: { $in: able.map((m) => m._id) },
          status: { $in: OPEN_VISIT_STATUSES },
        },
      },
      { $group: { _id: '$assignedMemberId', n: { $sum: 1 } } },
    ]);
    return this.asTargets(able, counts);
  }

  private asTargets(
    able: PartnerMemberDocument[],
    counts: { _id: Types.ObjectId; n: number }[],
  ): HandoffTarget[] {
    const load = new Map(counts.map((c) => [c._id.toString(), c.n]));
    return able.map((m) => ({
      id: m.id,
      name: m.fullName,
      load: load.get(m.id) ?? 0,
    }));
  }

  private async tellRecipients(
    onDuty: PartnerMemberDocument[],
    from: PartnerMemberDocument,
    lab: { target: HandoffTarget; items: unknown[] }[],
    visits: { target: HandoffTarget; items: unknown[] }[],
  ) {
    const given = new Map<string, { lab: number; visits: number }>();
    const add = (id: string, key: 'lab' | 'visits', n: number) => {
      const entry = given.get(id) ?? { lab: 0, visits: 0 };
      entry[key] += n;
      given.set(id, entry);
    };
    lab.forEach((s) => add(s.target.id, 'lab', s.items.length));
    visits.forEach((s) => add(s.target.id, 'visits', s.items.length));
    for (const [id, n] of given) {
      const member = onDuty.find((m) => m.id === id);
      if (!member) continue;
      const parts = [
        n.lab ? `${n.lab} lab report${n.lab === 1 ? '' : 's'}` : '',
        n.visits ? `${n.visits} visit${n.visits === 1 ? '' : 's'} today` : '',
      ].filter(Boolean);
      await this.notifications
        .create(member.userId.toString(), {
          trigger: 'partner_handoff',
          category: 'general',
          title: 'Work handed over to you',
          message: `${from.fullName} went off duty. ${parts.join(' and ')} are now with you.`,
          lockScreenText: 'Work handed over to you',
          actionLabel: 'Open',
          actionRoute: n.lab ? '/partner/lab/queue' : '/partner/appointments',
        })
        .catch(() => undefined);
    }
  }

  async reactivate(actor: PartnerActor, id: string) {
    const member = await this.getMember(actor, id);
    if (member.status !== MemberStatus.SUSPENDED)
      throw new BadRequestException('Member is not suspended');
    member.status = MemberStatus.ACTIVE;
    member.set('suspension', undefined);
    await member.save();
    await this.userModel.updateOne(
      { _id: member.userId },
      { $set: { status: UserStatus.ACTIVE } },
    );
    await this.record(actor, AuditAction.PARTNER_STAFF_SUSPEND, member, {
      suspended: false,
    });
    return this.toResponse(member, actor);
  }

  async resendInvite(actor: PartnerActor, id: string) {
    const member = await this.getMember(actor, id);
    if (member.status !== MemberStatus.INVITED)
      throw new BadRequestException('This member has already joined');
    const { token, hash } = this.newToken();
    member.inviteTokenHash = hash;
    member.inviteExpiresAt = new Date(Date.now() + INVITE_TTL_MS);
    await member.save();
    const inviteUrl = this.inviteUrl(token);
    await this.sendInviteEmail(
      member,
      actor.provider.name,
      actor.member.fullName,
      inviteUrl,
    );
    return { member: this.toResponse(member, actor), inviteUrl };
  }

  /** Withdraws an invitation that hasn't been accepted. Joined members are suspended instead, keeping their audit trail. */
  async revokeInvite(actor: PartnerActor, id: string) {
    const member = await this.getMember(actor, id);
    if (member.status !== MemberStatus.INVITED) {
      throw new BadRequestException(
        'Joined members are suspended, not removed, so their activity stays auditable',
      );
    }
    await this.memberModel.deleteOne({ _id: member._id });
    await this.userModel.deleteOne({
      _id: member.userId,
      role: UserRole.PARTNER,
      passwordHash: { $exists: false },
    });
    await this.record(actor, AuditAction.PARTNER_STAFF_UPDATE, member, {
      inviteRevoked: true,
    });
    return { id: member.id, removed: true };
  }

  // ── Public invite acceptance ──────────────────────────────────────────────

  async describeInvite(token: string) {
    const member = await this.findInvite(token);
    const provider = await this.providerModel
      .findById(member.providerId)
      .select('name type')
      .exec();
    const orgType = orgTypeOf(provider?.type ?? '');
    return {
      email: member.email,
      fullName: member.fullName,
      organisationName: provider?.name ?? 'Your organisation',
      organisationType: orgType,
      role: member.role,
      roleLabel: roleLabel(orgType, member.role),
      expiresAt: member.inviteExpiresAt?.toISOString(),
    };
  }

  async acceptInvite(dto: AcceptInviteDto): Promise<AuthTokensResponseDto> {
    const member = await this.findInvite(dto.token);
    const now = new Date();
    await this.userModel.updateOne(
      { _id: member.userId },
      {
        $set: {
          passwordHash: await bcrypt.hash(dto.password, 10),
          status: UserStatus.ACTIVE,
          consent: {
            termsAccepted: true,
            privacyAccepted: true,
            healthDataProcessingAccepted: true,
            version: CURRENT_CONSENT_VERSION,
            acceptedAt: now,
          },
        },
      },
    );
    member.status = MemberStatus.ACTIVE;
    member.joinedAt = now;
    member.inviteTokenHash = undefined;
    member.inviteExpiresAt = undefined;
    await member.save();

    await this.audit.record({
      actorId: member.userId.toString(),
      action: AuditAction.PARTNER_STAFF_ACCEPT,
      targetType: 'PartnerMember',
      targetId: member.id,
      metadata: { providerId: member.providerId.toString(), role: member.role },
    });
    await this.notifier.emit(member.providerId, {
      trigger: PartnerTrigger.STAFF_JOINED,
      title: 'Staff member joined',
      message: `${member.fullName} accepted their invitation (${member.role}).`,
      safeMessage:
        'A staff member accepted their invitation to your organisation.',
      route: '/partner/staff',
      data: { memberId: member.id, role: member.role },
      excludeUserId: member.userId.toString(),
    });
    return this.auth.loginForTokens({ email: member.email, password: dto.password });
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  /** Shared by Staff → Suspend and Security & Logs → Freeze account. */
  private async suspendMember(
    actor: PartnerActor,
    member: PartnerMemberDocument,
    details: Pick<MemberSuspension, 'source' | 'reason' | 'activityId'>,
  ) {
    if (member.isOwner)
      throw new BadRequestException(
        "The organisation owner can't be suspended",
      );
    if (member.userId.toString() === actor.userId)
      throw new BadRequestException("You can't suspend yourself");
    if (member.status !== MemberStatus.ACTIVE)
      throw new BadRequestException(
        member.status === MemberStatus.SUSPENDED
          ? `${member.fullName} is already suspended`
          : 'Only an active member can be suspended',
      );
    if (member.role === StaffRole.ADMIN)
      await this.assertAnotherAdmin(actor, member);
    member.status = MemberStatus.SUSPENDED;
    member.onDuty = false;
    member.suspension = {
      at: new Date(),
      byUserId: new Types.ObjectId(actor.userId),
      byName: actor.member.fullName,
      ...details,
    };
    await member.save();
    // Staff logins belong to exactly one organisation, so suspending the member blocks the login too.
    // A new session id invalidates the tokens they hold right now.
    await this.userModel.updateOne(
      { _id: member.userId },
      {
        $set: { status: UserStatus.INACTIVE, partnerSessionId: randomUUID() },
      },
    );
    this.live.endSessions(member.userId.toString(), 'frozen');
  }

  /**
   * A new or changed registration number goes back to Ayuva for verification;
   * prescription signing stays locked until an admin approves it. Returns
   * whether it was (re)submitted. A clinic owner's number is already verified
   * when it's the clinic's own verified registration.
   */
  private resubmitRegistration(
    actor: PartnerActor,
    member: PartnerMemberDocument,
  ): boolean {
    const number = member.registrationNumber;
    if (!number) {
      member.set('registrationVerification', undefined);
      return false;
    }
    if (member.registrationVerification?.number === number) return false;
    if (registrationStateOf(member, actor.provider).status === 'verified')
      return false;
    member.registrationVerification = {
      status: RegistrationReview.PENDING,
      number,
      submittedAt: new Date(),
    };
    return true;
  }

  private alertRegistrationSubmitted(
    actor: PartnerActor,
    member: PartnerMemberDocument,
  ) {
    return this.notifications
      .notifyAdmins({
        trigger: 'doctor_registration_submitted',
        title: 'Doctor licence to verify',
        message: `${member.fullName} (${actor.provider.name}) submitted medical registration ${member.registrationNumber}. Their prescription signing stays locked until it's verified.`,
        lockScreenText: 'A doctor licence is waiting for verification',
        actionLabel: 'Review',
        actionRoute: '/admin/verification',
      })
      .catch(() => undefined);
  }

  private async findInvite(token: string): Promise<PartnerMemberDocument> {
    const hash = createHash('sha256').update(token).digest('hex');
    const member = await this.memberModel.findOne({
      inviteTokenHash: hash,
      status: MemberStatus.INVITED,
    });
    if (
      !member ||
      !member.inviteExpiresAt ||
      member.inviteExpiresAt < new Date()
    ) {
      throw new NotFoundException(
        'This invitation is invalid or has expired — ask your administrator to resend it',
      );
    }
    return member;
  }

  private async getMember(
    actor: PartnerActor,
    id: string,
  ): Promise<PartnerMemberDocument> {
    const member = Types.ObjectId.isValid(id)
      ? await this.memberModel.findOne({
          _id: id,
          providerId: actor.provider._id,
        })
      : null;
    if (!member) throw new NotFoundException('Staff member not found');
    return member;
  }

  private assertAssignable(actor: PartnerActor, role: StaffRole) {
    if (!assignableRoles(actor.orgType).includes(role)) {
      throw new BadRequestException(
        `A ${actor.orgType} organisation can't assign the ${role} role`,
      );
    }
  }

  /** An organisation must always keep at least one active administrator. */
  private async assertAnotherAdmin(
    actor: PartnerActor,
    member: PartnerMemberDocument,
  ) {
    const others = await this.memberModel.countDocuments({
      providerId: actor.provider._id,
      role: StaffRole.ADMIN,
      status: MemberStatus.ACTIVE,
      _id: { $ne: member._id },
    });
    if (others === 0)
      throw new ForbiddenException(
        'Your organisation must keep at least one active administrator',
      );
  }

  /** Assigned appointments today and over the next 7 days, per member — the roster's workload column. */
  private async workload(
    providerId: Types.ObjectId,
  ): Promise<Map<string, { today: number; week: number }>> {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const tomorrow = new Date(start.getTime() + 86_400_000);
    const weekEnd = new Date(start.getTime() + 7 * 86_400_000);
    const slots = await this.slotModel
      .find({ providerId, date: { $gte: start, $lt: weekEnd } })
      .select('_id date')
      .lean()
      .exec();
    const slotDate = new Map(slots.map((s) => [s._id.toString(), s.date]));
    const appts = await this.appointmentModel
      .find({
        providerId,
        slotId: { $in: slots.map((s) => s._id) },
        assignedMemberId: { $exists: true },
        status: {
          $in: [
            AppointmentStatus.CONFIRMED,
            AppointmentStatus.REQUESTED,
            AppointmentStatus.COMPLETED,
          ],
        },
      })
      .select('assignedMemberId slotId')
      .lean()
      .exec();
    const load = new Map<string, { today: number; week: number }>();
    for (const a of appts) {
      const key = a.assignedMemberId!.toString();
      const entry = load.get(key) ?? { today: 0, week: 0 };
      entry.week += 1;
      const d = slotDate.get(a.slotId.toString());
      if (d && d >= start && d < tomorrow) entry.today += 1;
      load.set(key, entry);
    }
    return load;
  }

  private newToken() {
    const token = randomBytes(32).toString('hex');
    return { token, hash: createHash('sha256').update(token).digest('hex') };
  }

  private inviteUrl(token: string) {
    return `${this.config.get<string>('frontend.url') ?? ''}/partner/accept-invite?token=${token}`;
  }

  private sendInviteEmail(
    member: PartnerMemberDocument,
    orgName: string,
    inviterName: string,
    url: string,
  ) {
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return this.mail.sendMail(
      member.email,
      `You're invited to join ${orgName} on Ayuva`,
      `<div style="font-family:Arial,sans-serif;max-width:520px">
        <p>${esc(inviterName)} invited you to join <strong>${esc(orgName)}</strong> on the Ayuva Partner Portal as <strong>${esc(member.role)}</strong>.</p>
        <p><a href="${esc(url)}" style="background:#0E7C7B;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Accept invitation</a></p>
        <p style="color:#889;font-size:12px">This link expires in 7 days. If you weren't expecting it, ignore this email.</p>
      </div>`,
    );
  }

  private record(
    actor: PartnerActor,
    action: AuditAction,
    member: PartnerMemberDocument,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      targetType: 'PartnerMember',
      targetId: member.id,
      metadata: {
        providerId: actor.provider.id,
        memberName: member.fullName,
        ...metadata,
      },
      ipAddress: actor.ip,
    });
  }

  toResponse(
    m: PartnerMemberDocument,
    actor: Pick<PartnerActor, 'orgType' | 'provider'>,
    load?: { today: number; week: number },
  ) {
    return {
      id: m.id,
      userId: m.userId.toString(),
      fullName: m.fullName,
      email: m.email,
      phone: m.phone ?? null,
      role: m.role,
      roleLabel: roleLabel(actor.orgType, m.role),
      isOwner: m.isOwner,
      status: m.status,
      title: m.title ?? null,
      department: m.department ?? null,
      specialization: m.specialization ?? null,
      registrationNumber: m.registrationNumber ?? null,
      registration: registrationStateOf(m, actor.provider),
      fieldCollector: m.fieldCollector ?? false,
      dutySchedule: (m.dutySchedule ?? []).map((b) => ({
        day: b.day,
        start: b.start,
        end: b.end,
      })),
      onDuty: m.onDuty ?? false,
      dutyStatusAt: m.dutyStatusAt?.toISOString() ?? null,
      revenueSharePercent: m.revenueSharePercent ?? null,
      consultationFee: m.consultationFee ?? null,
      suspension: m.suspension
        ? {
            at: m.suspension.at.toISOString(),
            byName: m.suspension.byName ?? null,
            reason: m.suspension.reason ?? null,
            source: m.suspension.source,
          }
        : null,
      invitedAt: m.createdAt?.toISOString() ?? null,
      inviteExpiresAt: m.inviteExpiresAt?.toISOString() ?? null,
      joinedAt: m.joinedAt?.toISOString() ?? null,
      lastActiveAt: m.lastActiveAt?.toISOString() ?? null,
      appointmentsToday: load?.today ?? 0,
      appointmentsWeek: load?.week ?? 0,
    };
  }
}
