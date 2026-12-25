import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { LiveBus } from '../../common/live/live-bus.service';
import { buildSafeRegex } from '../../common/utils/regex.util';
import {
  HealthProfile,
  HealthProfileDocument,
} from '../../core/health-profile/schemas/health-profile.schema';
import {
  AdmissionDocument,
  AdmissionStatus,
  PartnerAdmission,
} from '../hospital/schemas/admission.schema';
import {
  OtCase,
  OtCaseDocument,
  OtStatus,
} from '../hospital/schemas/ot.schema';
import { PartnerNotifierService } from '../notify/partner-notifier.service';
import { PartnerTrigger } from '../notify/partner-triggers';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import {
  COMPONENT_LABEL,
  NEEDS_CROSS_MATCH,
  bagCode,
  compatibility,
  parseGroup,
  suggestBags,
  type BloodGroup,
} from './blood-rules';
import { BloodStockService } from './blood-stock.service';
import {
  CrossMatchDto,
  RequestBloodDto,
  RequestsQueryDto,
} from './dto/blood-bank.dto';
import { withNextNo } from './numbering';
import {
  AssignedBag,
  BagStatus,
  BloodRequest,
  BloodRequestDocument,
  HOLDING,
  RequestStatus,
} from './schemas/blood-bank.schema';

const DAY = 86_400_000;
const LIVE: RequestStatus[] = ['open', 'ready'];
const URGENCY: Record<string, number> = { emergency: 0, urgent: 1, routine: 2 };
/** Cases whose pre-op checklist is still open. */
const BEFORE_THEATRE = [OtStatus.SCHEDULED, OtStatus.PRE_OP];
const THEATRE_OVER = [
  OtStatus.COMPLETED,
  OtStatus.CANCELLED,
  OtStatus.POSTPONED,
];

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What a theatre case shows about its blood. */
export interface CaseBlood {
  id: string;
  requestNo: string;
  component: string;
  units: number;
  group: BloodGroup | null;
  /** Read from the patient's own sample here; null until then. */
  testedGroup: BloodGroup | null;
  status: RequestStatus;
  /** Cross-matched and waiting: assigned or already issued, not yet given. */
  ready: number;
  given: number;
  bags: { bagNo: string; group: BloodGroup; status: BagStatus }[];
}

/**
 * Blood asked for a ward patient, a theatre case or another hospital, and the
 * bags cross-matched for it. A bag is taken from stock by an update that only
 * succeeds while it is still free, so two people can't assign the same one.
 */
@Injectable()
export class BloodRequestsService {
  constructor(
    @InjectModel(BloodRequest.name)
    private readonly requestModel: Model<BloodRequestDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(OtCase.name)
    private readonly caseModel: Model<OtCaseDocument>,
    @InjectModel(HealthProfile.name)
    private readonly profileModel: Model<HealthProfileDocument>,
    private readonly stock: BloodStockService,
    private readonly notifier: PartnerNotifierService,
    private readonly live: LiveBus,
    private readonly audit: AuditLogService,
  ) {}

  // ── The queue ─────────────────────────────────────────────────────────────

  async list(actor: PartnerActor, q: RequestsQueryDto) {
    const view = q.view ?? 'open';
    const filter: QueryFilter<BloodRequestDocument> = {
      providerId: actor.provider._id,
    };
    if (view === 'open') filter.status = { $in: LIVE };
    if (view === 'closed') {
      filter.status = { $nin: LIVE };
      filter.updatedAt = { $gte: new Date(Date.now() - 30 * DAY) };
    }
    if (q.admissionId) filter.admissionId = new Types.ObjectId(q.admissionId);
    if (q.otCaseId) filter.otCaseId = new Types.ObjectId(q.otCaseId);
    if (q.q?.trim()) {
      const rx = buildSafeRegex(q.q.trim());
      filter.$or = [
        { requestNo: rx },
        { patientName: rx },
        { admissionNo: rx },
        { otCaseNo: rx },
        { 'hospital.name': rx },
        { 'bags.bagNo': buildSafeRegex(bagCode(q.q)) },
      ];
    }
    const rows = await this.requestModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(300)
      .exec();
    const gone = await this.patientsGone(rows);
    const out = rows.map((r) => ({
      ...this.out(r),
      patientGone: gone.has(r.id),
    }));
    if (view === 'open')
      out.sort(
        (a, b) =>
          URGENCY[a.priority] - URGENCY[b.priority] ||
          (a.neededBy ?? '9').localeCompare(b.neededBy ?? '9') ||
          a.createdAt.localeCompare(b.createdAt),
      );
    return out;
  }

  async request(actor: PartnerActor, dto: RequestBloodDto) {
    const patient = await this.patientFor(actor, dto);
    const profile =
      !dto.group && patient.patientId
        ? await this.profileModel
            .findOne({ userId: patient.patientId })
            .select('bloodGroup')
            .lean()
            .exec()
        : null;
    const r = await withNextNo(
      this.requestModel,
      actor.provider._id,
      'BR',
      (requestNo) =>
        this.requestModel.create({
          providerId: actor.provider._id,
          requestNo,
          source: dto.source,
          ...patient,
          statedGroup:
            dto.group ?? parseGroup(profile?.bloodGroup) ?? undefined,
          component: dto.component,
          units: dto.units,
          priority: dto.priority ?? 'routine',
          neededBy: dto.neededBy ? new Date(dto.neededBy) : undefined,
          indication: dto.indication || undefined,
          requestedByMemberId: actor.member._id,
          requestedByName: actor.member.fullName,
        }),
    );
    await this.record(
      actor,
      r,
      `${r.requestNo}: ${count(r.units, 'unit')} of ${COMPONENT_LABEL[r.component]} requested`,
    );
    await this.notifier.emit(actor.provider._id, {
      trigger: PartnerTrigger.BLOOD_REQUESTED,
      title: `${r.priority === 'routine' ? 'Blood requested' : `${r.priority === 'emergency' ? 'Emergency' : 'Urgent'} blood request`} — ${r.requestNo}`,
      message: `${count(r.units, 'unit')} of ${COMPONENT_LABEL[r.component]}${r.statedGroup ? ` ${r.statedGroup}` : ''} for ${r.hospital?.name ?? `${r.patientName}, ${r.location}`}.`,
      safeMessage: `Blood request ${r.requestNo} is waiting in the Blood Bank.`,
      route: '/partner/blood-bank',
      params: { tab: 'requests' },
      data: { requestId: r.id },
      excludeUserId: actor.userId,
    });
    await this.changed(actor, r);
    return this.out(r);
  }

  async cancel(actor: PartnerActor, id: string, reason: string) {
    const r = await this.open(actor, id);
    const out = r.bags.filter((b) =>
      ['issued', 'transfusing'].includes(b.status),
    );
    if (out.length)
      throw new ConflictException(
        `${out.map((b) => b.bagNo).join(', ')} already left the blood bank — take ${out.length === 1 ? 'it' : 'them'} back first`,
      );
    for (const b of r.bags.filter((x) => x.status === 'reserved'))
      await this.giveBack(actor, r, b, 'released');
    // Bags already given to the patient stay on record: the rest isn't needed.
    const used = r.bags.some((b) =>
      ['transfused', 'dispatched'].includes(b.status),
    );
    const saved = await this.requestModel
      .findOneAndUpdate(
        { _id: r._id, status: { $in: LIVE } },
        {
          $set: {
            status: used ? 'completed' : 'cancelled',
            cancelReason: reason,
            closedAt: new Date(),
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!saved) throw new ConflictException('This request is already closed');
    await this.record(actor, saved, `${r.requestNo} closed: ${reason}`);
    await this.changed(actor, saved);
    return this.out(saved);
  }

  // ── Cross-match and issue ─────────────────────────────────────────────────

  /** Bags that could go to this patient, best first. */
  async suggestions(actor: PartnerActor, id: string, sample?: BloodGroup) {
    const r = await this.load(actor, id);
    const now = new Date();
    const [settings, bags] = await Promise.all([
      this.stock.settings(actor.provider._id),
      this.stock.usableBags(actor.provider._id, r.component),
    ]);
    const failed = new Set(r.failedMatches.map((f) => f.bagNo));
    return suggestBags(
      bags
        .filter((b) => !failed.has(b.bagNo))
        .map((b) => this.stock.unitOut(b, now, settings.expiryAlertDays))
        .map((b) => ({ ...b, expiresAt: new Date(b.expiresAt) })),
      r.component,
      sample ?? r.testedGroup ?? r.statedGroup ?? null,
      now,
    )
      .slice(0, 40)
      .map((b) => ({
        ...b,
        history: undefined,
        expiresAt: b.expiresAt.toISOString(),
      }));
  }

  /**
   * The technician's result for one bag. "Compatible" assigns it to this
   * request — unless the groups rule it out, which no tick can override.
   */
  async crossMatch(actor: PartnerActor, id: string, dto: CrossMatchDto) {
    const r = await this.open(actor, id);
    const held = r.bags.filter((b) => HOLDING.includes(b.status));
    if (held.length >= r.units)
      throw new ConflictException(
        `${r.requestNo} already has its ${count(r.units, 'bag')}`,
      );
    const unit = await this.stock.findBag(actor.provider._id, dto.bagNo);
    if (!unit)
      throw new NotFoundException(`No bag is labelled ${bagCode(dto.bagNo)}`);
    if (unit.component !== r.component)
      throw new ConflictException(
        `Bag ${unit.bagNo} is ${COMPONENT_LABEL[unit.component]}; the request is for ${COMPONENT_LABEL[r.component]}`,
      );
    if (unit.status === 'quarantine' || unit.status === 'blocked')
      throw new ConflictException(
        `Bag ${unit.bagNo} is locked in quarantine: its infection screening isn't clear`,
      );
    if (unit.status !== 'available')
      throw new ConflictException(
        `Bag ${unit.bagNo} isn't free (${unit.status})`,
      );
    if (unit.expiresAt <= new Date())
      throw new ConflictException(`Bag ${unit.bagNo} has expired — discard it`);
    if (r.failedMatches.some((f) => f.bagNo === unit.bagNo))
      throw new ConflictException(
        `Bag ${unit.bagNo} already failed the cross-match for this patient`,
      );

    const tested = await this.patientGroup(actor, r, dto, held);
    // Another hospital that sent no sample asks by group and matches it itself.
    const group = tested ?? r.statedGroup;
    if (!group)
      throw new BadRequestException("Enter the patient's group first");
    const fit = compatibility(r.component, group, unit.group);
    if (fit.level === 'incompatible') {
      await this.mismatch(actor, r, unit.bagNo, fit.reason, 'cross-match');
      throw new ConflictException(`Stop: ${fit.reason}`);
    }

    const testedNow =
      tested && tested !== r.testedGroup
        ? {
            testedGroup: tested,
            testedAt: new Date(),
            testedByName: actor.member.fullName,
          }
        : {};
    if (!dto.compatible) {
      const saved = await this.requestModel
        .findOneAndUpdate(
          { _id: r._id, status: { $in: LIVE } },
          {
            $set: testedNow,
            $push: {
              failedMatches: {
                bagNo: unit.bagNo,
                at: new Date(),
                byName: actor.member.fullName,
                note: dto.note || undefined,
              },
            },
          },
          { returnDocument: 'after' },
        )
        .exec();
      if (!saved) throw new ConflictException('This request is already closed');
      await this.record(
        actor,
        saved,
        `${r.requestNo}: bag ${unit.bagNo} not compatible`,
      );
      this.live.publish(actor.provider._id, 'blood');
      return this.out(saved);
    }
    if (fit.level === 'caution' && !dto.note)
      throw new BadRequestException(
        `${fit.reason}. Write down why this bag is used`,
      );

    const crossMatched = NEEDS_CROSS_MATCH(r.component) && !!tested;
    const taken = await this.stock.moveStatus(
      unit._id,
      'available',
      'reserved',
      `${crossMatched ? 'Cross-matched' : 'Group checked'} for ${r.requestNo}`,
      actor,
      { requestId: r._id },
    );
    if (!taken) throw new ConflictException(`Bag ${unit.bagNo} was just taken`);
    const bag: AssignedBag = {
      unitId: unit._id,
      bagNo: unit.bagNo,
      group: unit.group,
      expiresAt: unit.expiresAt,
      status: 'reserved',
      crossMatched,
      matchedAt: new Date(),
      matchedByName: actor.member.fullName,
      note: dto.note || undefined,
    };
    const saved = await this.requestModel
      .findOneAndUpdate(
        { _id: r._id, status: { $in: LIVE } },
        { $set: testedNow, $push: { bags: bag } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!saved) {
      await this.stock.moveStatus(
        unit._id,
        'reserved',
        'available',
        `${r.requestNo} was closed meanwhile`,
        actor,
        { requestId: r._id },
      );
      throw new ConflictException('This request was just closed');
    }
    await this.record(
      actor,
      saved,
      `${r.requestNo}: bag ${unit.bagNo} (${unit.group}) ${crossMatched ? 'cross-matched' : 'group checked'} for ${group}`,
    );
    return this.settle(actor, saved);
  }

  /** The bag leaves the blood bank for the ward or theatre. */
  async issue(
    actor: PartnerActor,
    id: string,
    bagNo: string,
    handedTo?: string,
  ) {
    const r = await this.open(actor, id);
    if (r.source === 'external')
      throw new BadRequestException(
        'Bags for another hospital are dispatched, not issued',
      );
    const b = this.bag(r, bagNo, 'reserved');
    const unit = await this.stock.moveStatus(
      b.unitId,
      'reserved',
      'issued',
      `Issued for ${r.requestNo}${handedTo ? ` to ${handedTo}` : ''}`,
      actor,
      { requestId: r._id },
    );
    if (!unit)
      throw new ConflictException(
        `Bag ${b.bagNo} can't be issued — it has expired or was released`,
      );
    const saved = await this.setBag(r._id, b.unitId, 'reserved', 'issued', {
      issuedAt: new Date(),
      issuedByName: actor.member.fullName,
      ...(handedTo && { handedTo }),
    });
    await this.record(actor, r, `${r.requestNo}: bag ${b.bagNo} issued`);
    return this.settle(actor, saved ?? r);
  }

  /** Not needed after all, and never left the blood bank: back into stock. */
  async release(actor: PartnerActor, id: string, bagNo: string) {
    const r = await this.open(actor, id);
    const b = this.bag(r, bagNo, 'reserved');
    await this.giveBack(actor, r, b, 'released');
    await this.record(actor, r, `${r.requestNo}: bag ${b.bagNo} released`);
    return this.settle(actor, await this.load(actor, id));
  }

  /**
   * An issued bag comes back unused. It only returns to stock if it was kept
   * at its temperature the whole time; otherwise it is discarded.
   */
  async takeBack(
    actor: PartnerActor,
    id: string,
    bagNo: string,
    coldChainKept: boolean,
  ) {
    const r = await this.open(actor, id);
    const b = this.bag(r, bagNo, 'issued');
    await this.giveBack(actor, r, b, coldChainKept ? 'returned' : 'discarded');
    await this.record(
      actor,
      r,
      `${r.requestNo}: bag ${b.bagNo} returned, ${coldChainKept ? 'back in stock' : 'discarded (cold chain broken)'}`,
    );
    return this.settle(actor, await this.load(actor, id));
  }

  // ── Shared with theatre, transfusions and dispatch ────────────────────────

  /** The blood asked for each theatre case, for its console and the wall screen. */
  async forCases(
    providerId: Types.ObjectId,
    caseIds: Types.ObjectId[],
  ): Promise<Map<string, CaseBlood[]>> {
    const out = new Map<string, CaseBlood[]>();
    if (!caseIds.length) return out;
    const rows = await this.requestModel
      .find({
        providerId,
        otCaseId: { $in: caseIds },
        status: { $ne: 'cancelled' },
      })
      .sort({ createdAt: 1 })
      .exec();
    for (const r of rows) {
      const key = r.otCaseId!.toString();
      const bags = r.bags.filter((b) => HOLDING.includes(b.status));
      const n = (...s: BagStatus[]) =>
        bags.filter((b) => s.includes(b.status)).length;
      out.set(key, [
        ...(out.get(key) ?? []),
        {
          id: r.id,
          requestNo: r.requestNo,
          component: COMPONENT_LABEL[r.component],
          units: r.units,
          group: r.testedGroup ?? r.statedGroup ?? null,
          testedGroup: r.testedGroup ?? null,
          status: r.status,
          ready: n('reserved', 'issued'),
          given: n('transfusing', 'transfused'),
          bags: bags.map(({ bagNo, group, status }) => ({
            bagNo,
            group,
            status,
          })),
        },
      ]);
    }
    return out;
  }

  async byId(
    providerId: Types.ObjectId,
    id: Types.ObjectId,
  ): Promise<BloodRequestDocument | null> {
    return this.requestModel.findOne({ _id: id, providerId }).exec();
  }

  /** The group last tested for this patient here, whichever request it was for. */
  async lastTested(
    providerId: Types.ObjectId,
    who: {
      patientId?: Types.ObjectId;
      admissionId?: Types.ObjectId;
      otCaseId?: Types.ObjectId;
    },
    except?: Types.ObjectId,
  ) {
    const same = Object.entries(who)
      .filter(([, v]) => v)
      .map(([k, v]) => ({ [k]: v }));
    if (!same.length) return null;
    return this.requestModel
      .findOne({
        providerId,
        testedGroup: { $exists: true },
        $or: same,
        ...(except && { _id: { $ne: except } }),
      })
      .sort({ testedAt: -1 })
      .select('requestNo testedGroup testedAt')
      .exec();
  }

  /** Moves one assigned bag on, only from the status it is expected to be in. */
  async setBag(
    requestId: Types.ObjectId,
    unitId: Types.ObjectId,
    from: BagStatus,
    to: BagStatus,
    set: Partial<AssignedBag> = {},
  ): Promise<BloodRequestDocument | null> {
    const fields = Object.fromEntries(
      Object.entries({ ...set, status: to }).map(([k, v]) => [
        `bags.$.${k}`,
        v,
      ]),
    );
    return this.requestModel
      .findOneAndUpdate(
        { _id: requestId, bags: { $elemMatch: { unitId, status: from } } },
        { $set: fields },
        { returnDocument: 'after' },
      )
      .exec();
  }

  /** Works out where the request stands from its bags, and tells whoever is waiting. */
  async settle(actor: PartnerActor, r: BloodRequestDocument) {
    if (!LIVE.includes(r.status)) return this.out(r);
    const held = r.bags.filter((b) => HOLDING.includes(b.status));
    const used = held.filter((b) =>
      ['transfused', 'dispatched'].includes(b.status),
    );
    const status: RequestStatus =
      used.length >= r.units
        ? 'completed'
        : held.length >= r.units
          ? 'ready'
          : 'open';
    if (status !== r.status) {
      const moved = await this.requestModel
        .updateOne(
          { _id: r._id, status: r.status },
          {
            $set: {
              status,
              ...(status === 'completed' && { closedAt: new Date() }),
            },
          },
        )
        .exec();
      r.status = status;
      if (moved.modifiedCount && status === 'ready')
        await this.tellRequester(actor, r);
    }
    await this.changed(actor, r);
    return this.out(r);
  }

  /** A bag refused because it was the wrong one: kept for the safety review. */
  mismatch(
    actor: PartnerActor,
    r: BloodRequestDocument | null,
    bagNo: string,
    why: string,
    where: string,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_BLOOD_MISMATCH,
      targetType: 'BloodRequest',
      targetId: r?.id,
      metadata: {
        providerId: actor.provider.id,
        label: `Bag ${bagNo} refused at ${where}: ${why}`,
      },
      ipAddress: actor.ip,
    });
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /**
   * The group tested from the patient's sample. It has to be entered once; a
   * result that differs from an earlier one usually means a mislabelled tube,
   * so it needs a note, and no bags matched to the old group may be left.
   */
  private async patientGroup(
    actor: PartnerActor,
    r: BloodRequestDocument,
    dto: CrossMatchDto,
    held: AssignedBag[],
  ): Promise<BloodGroup | undefined> {
    const now = dto.patientGroup;
    if (!now) {
      if (!r.testedGroup && r.source !== 'external')
        throw new BadRequestException(
          "Enter the patient's group as tested from their sample",
        );
      return r.testedGroup;
    }
    if (r.testedGroup === now) return now;
    if (r.testedGroup && held.length)
      throw new ConflictException(
        `This patient was tested ${r.testedGroup} and has bags matched to it — release them before changing the group`,
      );
    const earlier = r.testedGroup
      ? { group: r.testedGroup, from: r.requestNo }
      : await this.lastTested(
          actor.provider._id,
          {
            patientId: r.patientId,
            admissionId: r.admissionId,
            otCaseId: r.otCaseId,
          },
          r._id,
        ).then((e) =>
          e?.testedGroup ? { group: e.testedGroup, from: e.requestNo } : null,
        );
    if (earlier && earlier.group !== now && !dto.note)
      throw new ConflictException(
        `${earlier.from} recorded this patient as ${earlier.group}, not ${now}. Take a fresh sample, then note what you checked`,
      );
    return now;
  }

  private async giveBack(
    actor: PartnerActor,
    r: BloodRequestDocument,
    b: AssignedBag,
    how: 'released' | 'returned' | 'discarded',
  ) {
    const from = how === 'released' ? 'reserved' : 'issued';
    const lost = how === 'discarded';
    const unit = await this.stock.moveStatus(
      b.unitId,
      from,
      lost ? 'discarded' : 'available',
      `${r.requestNo}: ${lost ? 'returned with a broken cold chain' : how}`,
      actor,
      { requestId: r._id, ...(lost && { discardReason: 'cold_chain' }) },
    );
    if (!unit) throw new ConflictException(`Bag ${b.bagNo} was just moved on`);
    await this.setBag(r._id, b.unitId, from, how);
  }

  private async patientFor(actor: PartnerActor, dto: RequestBloodDto) {
    const providerId = actor.provider._id;
    if (dto.source === 'external') {
      if (!actor.permissions.includes(Perm.BLOOD_MANAGE))
        throw new ForbiddenException(
          "Only the blood bank logs another hospital's request",
        );
      if (!dto.hospital)
        throw new BadRequestException('Name the hospital that is asking');
      if (!dto.group)
        throw new BadRequestException('Choose the blood group it asked for');
      return {
        hospital: dto.hospital,
        patientName: dto.patientName ?? '',
        location: dto.hospital.name,
      };
    }
    if (dto.source === 'ward') {
      const a = dto.admissionId
        ? await this.admissionModel
            .findOne({ _id: dto.admissionId, providerId })
            .exec()
        : null;
      if (!a) throw new NotFoundException('Admission not found');
      if (a.status !== AdmissionStatus.ADMITTED)
        throw new BadRequestException('This patient has been discharged');
      return {
        admissionId: a._id,
        admissionNo: a.admissionNo,
        patientId: a.patientId,
        patientName: a.patientName,
        age: a.age,
        gender: a.gender,
        location: `${a.wardName} / ${a.bedLabel}`,
      };
    }
    const c = dto.otCaseId
      ? await this.caseModel.findOne({ _id: dto.otCaseId, providerId }).exec()
      : null;
    if (!c) throw new NotFoundException('Theatre case not found');
    if (THEATRE_OVER.includes(c.status))
      throw new BadRequestException(`This operation is ${c.status}`);
    return {
      otCaseId: c._id,
      otCaseNo: c.caseNo,
      admissionId: c.admissionId,
      admissionNo: c.admissionNo,
      patientId: c.patientId,
      patientName: c.patientName,
      age: c.age,
      gender: c.gender,
      location: c.roomName,
    };
  }

  /** Open requests whose patient went home or whose operation is off: their bags can go back. */
  private async patientsGone(rows: BloodRequestDocument[]) {
    const open = rows.filter((r) => LIVE.includes(r.status));
    const ids = (k: 'otCaseId' | 'admissionId') =>
      open.flatMap((r) => (r[k] ? [r[k]] : []));
    const [cases, stays] = await Promise.all([
      this.caseModel
        .find({ _id: { $in: ids('otCaseId') }, status: { $in: THEATRE_OVER } })
        .distinct('_id')
        .exec(),
      this.admissionModel
        .find({
          _id: { $in: ids('admissionId') },
          status: { $ne: AdmissionStatus.ADMITTED },
        })
        .distinct('_id')
        .exec(),
    ]);
    const over = new Set([...cases, ...stays].map((x) => String(x)));
    return new Set(
      open
        .filter(
          (r) =>
            over.has(String(r.otCaseId)) || over.has(String(r.admissionId)),
        )
        .map((r) => r.id),
    );
  }

  private async tellRequester(actor: PartnerActor, r: BloodRequestDocument) {
    if (!r.requestedByMemberId) return;
    await this.notifier.emit(actor.provider._id, {
      trigger: PartnerTrigger.BLOOD_READY,
      title: `Blood ready — ${r.requestNo}`,
      message: `${count(r.units, 'unit')} of ${COMPONENT_LABEL[r.component]} ${r.testedGroup ?? r.statedGroup ?? ''} for ${r.hospital?.name ?? `${r.patientName}, ${r.location}`}: ${r.bags
        .filter((b) => HOLDING.includes(b.status))
        .map((b) => b.bagNo)
        .join(', ')}.`,
      safeMessage: `Blood request ${r.requestNo} is ready.`,
      ...(r.otCaseId
        ? {
            route: '/partner/ot',
            params: { caseId: r.otCaseId.toString() },
          }
        : r.admissionId
          ? {
              route: '/partner/wards',
              params: {
                admissionId: r.admissionId.toString(),
                tab: 'Blood',
              },
            }
          : { route: '/partner/blood-bank', params: { tab: 'requests' } }),
      memberIds: [r.requestedByMemberId.toString()],
      excludeUserId: actor.userId,
    });
  }

  /** Every change of a request: screens refresh and the theatre checklist follows. */
  private async changed(actor: PartnerActor, r: BloodRequestDocument) {
    await this.syncChecklist(actor, r);
    this.live.publish(actor.provider._id, 'blood');
  }

  /**
   * "Blood arranged" on the pre-op checklist ticks itself once every request
   * of the case has its bags, and unticks if one is taken away. A tick someone
   * made by hand is left alone.
   */
  private async syncChecklist(actor: PartnerActor, r: BloodRequestDocument) {
    if (!r.otCaseId) return;
    const asked = await this.requestModel
      .find({ otCaseId: r.otCaseId, status: { $ne: 'cancelled' } })
      .select('status')
      .lean()
      .exec();
    const arranged =
      asked.length > 0 && asked.every((x) => x.status !== 'open');
    const at = { _id: r.otCaseId, status: { $in: BEFORE_THEATRE } };
    if (arranged)
      await this.caseModel
        .updateOne(
          { ...at, 'preOp.bloodArranged': { $exists: false } },
          {
            $set: {
              'preOp.bloodArranged': {
                at: new Date(),
                byName: `Blood bank (${actor.member.fullName})`,
                auto: true,
              },
            },
          },
        )
        .exec();
    else
      await this.caseModel
        .updateOne(
          { ...at, 'preOp.bloodArranged.auto': true },
          { $unset: { 'preOp.bloodArranged': 1 } },
        )
        .exec();
  }

  private bag(r: BloodRequestDocument, raw: string, status: BagStatus) {
    const code = bagCode(raw);
    const b = r.bags.find((x) => x.bagNo === code && x.status === status);
    if (!b)
      throw new NotFoundException(
        `Bag ${code} isn't ${status === 'reserved' ? 'waiting' : 'issued'} for ${r.requestNo}`,
      );
    return b;
  }

  private async load(actor: PartnerActor, id: string) {
    const r = Types.ObjectId.isValid(id)
      ? await this.byId(actor.provider._id, new Types.ObjectId(id))
      : null;
    if (!r) throw new NotFoundException('Blood request not found');
    return r;
  }

  private async open(actor: PartnerActor, id: string) {
    const r = await this.load(actor, id);
    if (!LIVE.includes(r.status))
      throw new ConflictException(`${r.requestNo} is ${r.status}`);
    return r;
  }

  out(r: BloodRequestDocument) {
    const iso = (d?: Date) => d?.toISOString() ?? null;
    return {
      id: r.id,
      requestNo: r.requestNo,
      source: r.source,
      status: r.status,
      priority: r.priority,
      admissionId: r.admissionId?.toString() ?? null,
      admissionNo: r.admissionNo ?? null,
      otCaseId: r.otCaseId?.toString() ?? null,
      otCaseNo: r.otCaseNo ?? null,
      hospital: r.hospital
        ? {
            name: r.hospital.name,
            contactName: r.hospital.contactName ?? null,
            phone: r.hospital.phone ?? null,
            address: r.hospital.address ?? null,
            gstin: r.hospital.gstin ?? null,
          }
        : null,
      patientName: r.patientName,
      age: r.age ?? null,
      gender: r.gender ?? null,
      location: r.location,
      statedGroup: r.statedGroup ?? null,
      testedGroup: r.testedGroup ?? null,
      testedAt: iso(r.testedAt),
      testedByName: r.testedByName ?? null,
      component: r.component,
      componentLabel: COMPONENT_LABEL[r.component],
      needsCrossMatch: NEEDS_CROSS_MATCH(r.component),
      units: r.units,
      assigned: r.bags.filter((b) => HOLDING.includes(b.status)).length,
      neededBy: iso(r.neededBy),
      indication: r.indication ?? null,
      requestedByName: r.requestedByName ?? null,
      createdAt: iso(r.createdAt) ?? '',
      bags: r.bags.map((b) => ({
        bagNo: b.bagNo,
        group: b.group,
        status: b.status,
        crossMatched: b.crossMatched,
        expiresAt: b.expiresAt.toISOString(),
        matchedAt: b.matchedAt.toISOString(),
        matchedByName: b.matchedByName ?? null,
        note: b.note ?? null,
        issuedAt: iso(b.issuedAt),
        issuedByName: b.issuedByName ?? null,
        handedTo: b.handedTo ?? null,
      })),
      failedMatches: r.failedMatches.map((f) => ({
        bagNo: f.bagNo,
        at: f.at.toISOString(),
        byName: f.byName ?? null,
        note: f.note ?? null,
      })),
      cancelReason: r.cancelReason ?? null,
      closedAt: iso(r.closedAt),
    };
  }

  private record(actor: PartnerActor, r: BloodRequestDocument, label: string) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_BLOOD_BANK,
      targetType: 'BloodRequest',
      targetId: r.id,
      metadata: {
        providerId: actor.provider.id,
        ...(r.patientId && { patientId: r.patientId.toString() }),
        label,
      },
      ipAddress: actor.ip,
    });
  }
}
