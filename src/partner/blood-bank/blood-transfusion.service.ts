import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { LiveBus } from '../../common/live/live-bus.service';
import { PartnerChargesService } from '../hospital/partner-charges.service';
import { PartnerTelemetryService } from '../hospital/partner-telemetry.service';
import {
  AdmissionDocument,
  AdmissionStatus,
  PartnerAdmission,
} from '../hospital/schemas/admission.schema';
import { OtCase, OtCaseDocument } from '../hospital/schemas/ot.schema';
import { PartnerNotifierService } from '../notify/partner-notifier.service';
import { PartnerTrigger } from '../notify/partner-triggers';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import {
  COMPONENT_LABEL,
  bagCode,
  compatibility,
  type BloodGroup,
} from './blood-rules';
import { BloodRequestsService } from './blood-requests.service';
import { BloodStockService } from './blood-stock.service';
import {
  BagCheckDto,
  EndTransfusionDto,
  StartTransfusionDto,
  TransfusionVitalsDto,
} from './dto/blood-bank.dto';
import {
  BilledLine,
  BloodRequestDocument,
  BloodTransfusion,
  BloodTransfusionDocument,
  BloodUnitDocument,
  VitalPhase,
} from './schemas/blood-bank.schema';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A bag is finished within four hours of leaving the fridge. */
const FINISH_WITHIN = 4 * HOUR;

interface Patient {
  admissionId?: Types.ObjectId;
  admissionNo?: string;
  otCaseId?: Types.ObjectId;
  otCaseNo?: string;
  patientId?: Types.ObjectId;
  name: string;
  location: string;
  /** Still in a bed here, so there is a chart and a bill to write to. */
  admitted: boolean;
}

interface Check {
  problems: string[];
  /** The wrong bag for this patient, not just a bag that isn't ready. */
  wrongBag: boolean;
  unit: BloodUnitDocument | null;
  request: BloodRequestDocument | null;
  patient: Patient;
  patientGroup: BloodGroup | null;
}

/**
 * The bedside: is this bag for this patient, then the transfusion from start
 * to finish. Starting it runs every check again on the server, so a stale
 * screen can't start the wrong bag, and puts the bag on the patient's bill.
 */
@Injectable()
export class BloodTransfusionService {
  constructor(
    @InjectModel(BloodTransfusion.name)
    private readonly transfusionModel: Model<BloodTransfusionDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(OtCase.name)
    private readonly caseModel: Model<OtCaseDocument>,
    private readonly stock: BloodStockService,
    private readonly requests: BloodRequestsService,
    private readonly charges: PartnerChargesService,
    private readonly telemetry: PartnerTelemetryService,
    private readonly notifier: PartnerNotifierService,
    private readonly live: LiveBus,
    private readonly audit: AuditLogService,
  ) {}

  /** Scan a bag at the bedside or in theatre: may it go to this patient? */
  async check(actor: PartnerActor, dto: BagCheckDto) {
    const c = await this.examine(actor, dto);
    if (c.wrongBag) await this.flag(actor, c, dto.bagNo);
    return {
      ok: !c.problems.length,
      problems: c.problems,
      bagNo: bagCode(dto.bagNo),
      bagGroup: c.unit?.group ?? null,
      component: c.unit ? COMPONENT_LABEL[c.unit.component] : null,
      expiresAt: c.unit?.expiresAt.toISOString() ?? null,
      patientName: c.patient.name,
      patientGroup: c.patientGroup,
      requestNo: c.request?.requestNo ?? null,
    };
  }

  async start(actor: PartnerActor, dto: StartTransfusionDto) {
    this.needVitals(dto.vitals);
    const c = await this.examine(actor, dto);
    if (c.wrongBag) await this.flag(actor, c, dto.bagNo);
    if (c.problems.length || !c.unit || !c.request || !c.patientGroup)
      throw new ConflictException(`Stop: ${c.problems.join('. ')}`);
    const { unit, request, patient, patientGroup } = c;
    const claimed = await this.stock.moveStatus(
      unit._id,
      'issued',
      'transfusing',
      `Transfusion started (${request.requestNo})`,
      actor,
      { requestId: request._id },
    );
    if (!claimed)
      throw new ConflictException(
        `Bag ${unit.bagNo} was just used or returned`,
      );
    const bag = request.bags.find(
      (b) => b.unitId.equals(unit._id) && b.status === 'issued',
    );
    let t: BloodTransfusionDocument;
    try {
      t = await this.transfusionModel.create({
        providerId: actor.provider._id,
        requestId: request._id,
        requestNo: request.requestNo,
        unitId: unit._id,
        bagNo: unit.bagNo,
        component: unit.component,
        bagGroup: unit.group,
        patientGroup,
        admissionId: patient.admissionId,
        admissionNo: patient.admissionNo,
        otCaseId: patient.otCaseId,
        otCaseNo: patient.otCaseNo,
        patientId: patient.patientId,
        patientName: patient.name,
        location: patient.location,
        issuedAt: bag?.issuedAt,
        startedAt: new Date(),
        startedByName: actor.member.fullName,
        checkedWith: dto.checkedWith || undefined,
        vitals: [this.reading('before', dto.vitals, actor)],
      });
    } catch (err) {
      await this.stock.moveStatus(
        unit._id,
        'transfusing',
        'issued',
        'Start not saved',
        actor,
        { requestId: request._id },
      );
      throw err;
    }
    const moved = await this.requests.setBag(
      request._id,
      unit._id,
      'issued',
      'transfusing',
    );
    const bill = await this.bill(actor, patient, unit, !!bag?.crossMatched);
    t.set(bill);
    await t.save();
    await this.chart(actor, patient, dto.vitals);
    await this.record(
      actor,
      t,
      `${t.requestNo}: transfusion of bag ${t.bagNo} (${t.bagGroup}) started for a ${t.patientGroup} patient`,
    );
    await this.requests.settle(actor, moved ?? request);
    return this.out(t);
  }

  /** The 15-minute check and any later one. */
  async logVitals(actor: PartnerActor, id: string, v: TransfusionVitalsDto) {
    this.needVitals(v);
    const t = await this.running(actor, id);
    t.vitals.push(this.reading('during', v, actor));
    await t.save();
    await this.chart(actor, await this.patientOf(actor, t), v);
    await this.record(actor, t, `${t.requestNo}: vitals during ${t.bagNo}`);
    this.live.publish(actor.provider._id, 'blood');
    return this.out(t);
  }

  async end(actor: PartnerActor, id: string, dto: EndTransfusionDto) {
    this.needVitals(dto.vitals);
    if (dto.outcome === 'stopped' && !dto.reaction)
      throw new BadRequestException('Write down why it was stopped');
    const running = await this.running(actor, id);
    const t = await this.transfusionModel
      .findOneAndUpdate(
        { _id: running._id, endedAt: { $exists: false } },
        {
          $set: {
            endedAt: new Date(),
            endedByName: actor.member.fullName,
            outcome: dto.outcome,
            ...(dto.volumeMl !== undefined && { volumeMl: dto.volumeMl }),
            ...(dto.reaction && { reaction: dto.reaction }),
          },
          $push: { vitals: this.reading('after', dto.vitals, actor) },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!t) throw new ConflictException('This transfusion has already ended');
    await this.stock.moveStatus(
      t.unitId,
      'transfusing',
      'transfused',
      dto.outcome === 'stopped' ? 'Transfusion stopped' : 'Transfused',
      actor,
      { requestId: t.requestId },
    );
    const request =
      (await this.requests.setBag(
        t.requestId,
        t.unitId,
        'transfusing',
        'transfused',
      )) ?? (await this.requests.byId(actor.provider._id, t.requestId));
    await this.chart(actor, await this.patientOf(actor, t), dto.vitals);
    await this.record(
      actor,
      t,
      `${t.requestNo}: bag ${t.bagNo} ${dto.outcome}${dto.reaction ? ' — reaction noted' : ''}`,
    );
    if (dto.reaction) await this.warnBloodBank(actor, t);
    if (request) await this.requests.settle(actor, request);
    return this.out(t);
  }

  async list(
    actor: PartnerActor,
    q: { admissionId?: string; otCaseId?: string },
  ) {
    const filter: QueryFilter<BloodTransfusionDocument> = {
      providerId: actor.provider._id,
    };
    if (q.admissionId) filter.admissionId = new Types.ObjectId(q.admissionId);
    if (q.otCaseId) filter.otCaseId = new Types.ObjectId(q.otCaseId);
    if (!q.admissionId && !q.otCaseId)
      filter.$or = [
        { endedAt: { $exists: false } },
        { startedAt: { $gte: new Date(Date.now() - 60 * DAY) } },
      ];
    const rows = await this.transfusionModel
      .find(filter)
      .sort({ startedAt: -1 })
      .limit(300)
      .exec();
    return rows
      .sort((a, b) => Number(!!a.endedAt) - Number(!!b.endedAt))
      .map((t) => this.out(t));
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async examine(actor: PartnerActor, dto: BagCheckDto): Promise<Check> {
    const patient = await this.bedside(actor, dto);
    const code = bagCode(dto.bagNo);
    const unit = await this.stock.findBag(actor.provider._id, code);
    const request = unit?.requestId
      ? await this.requests.byId(actor.provider._id, unit.requestId)
      : null;
    const same = (a?: Types.ObjectId, b?: Types.ObjectId) =>
      !!a && !!b && a.equals(b);
    const theirs =
      !!request &&
      (same(request.otCaseId, patient.otCaseId) ||
        same(request.admissionId, patient.admissionId) ||
        same(request.patientId, patient.patientId));
    const patientGroup =
      (theirs ? request.testedGroup : undefined) ??
      (
        await this.requests.lastTested(actor.provider._id, {
          patientId: patient.patientId,
          admissionId: patient.admissionId,
          otCaseId: patient.otCaseId,
        })
      )?.testedGroup ??
      null;

    const problems: string[] = [];
    let wrongBag = false;
    if (!unit) problems.push(`No bag is labelled ${code}`);
    else {
      const fit = patientGroup
        ? compatibility(unit.component, patientGroup, unit.group)
        : null;
      if (fit?.level === 'incompatible') {
        problems.push(fit.reason);
        wrongBag = true;
      }
      if (request && !theirs) {
        problems.push(
          `Bag ${code} was cross-matched for another patient (${request.requestNo})`,
        );
        wrongBag = true;
      }
      if (!patientGroup)
        problems.push("The blood bank hasn't tested this patient's group");
      if (unit.expiresAt <= new Date())
        problems.push(`Bag ${code} has expired`);
      if (!request)
        problems.push(
          unit.status === 'quarantine' || unit.status === 'blocked'
            ? `Bag ${code} is locked in quarantine`
            : `Bag ${code} isn't assigned to a patient`,
        );
      else if (unit.status === 'reserved')
        problems.push(`The blood bank hasn't issued bag ${code} yet`);
      else if (unit.status !== 'issued')
        problems.push(`Bag ${code} is already ${unit.status}`);
    }
    return { problems, wrongBag, unit, request, patient, patientGroup };
  }

  private async bedside(
    actor: PartnerActor,
    dto: BagCheckDto,
  ): Promise<Patient> {
    const providerId = actor.provider._id;
    if (!dto.admissionId === !dto.otCaseId)
      throw new BadRequestException('Choose the patient the bag is for');
    if (dto.otCaseId) {
      const c = await this.caseModel
        .findOne({ _id: dto.otCaseId, providerId })
        .exec();
      if (!c) throw new NotFoundException('Theatre case not found');
      const a = c.admissionId
        ? await this.admissionModel
            .findOne({ _id: c.admissionId, providerId })
            .select('status patientId')
            .exec()
        : null;
      return {
        otCaseId: c._id,
        otCaseNo: c.caseNo,
        admissionId: c.admissionId,
        admissionNo: c.admissionNo,
        patientId: c.patientId ?? a?.patientId,
        name: c.patientName,
        location: c.roomName,
        admitted: a?.status === AdmissionStatus.ADMITTED,
      };
    }
    const a = await this.admissionModel
      .findOne({ _id: dto.admissionId, providerId })
      .exec();
    if (!a) throw new NotFoundException('Admission not found');
    return {
      admissionId: a._id,
      admissionNo: a.admissionNo,
      patientId: a.patientId,
      name: a.patientName,
      location: `${a.wardName} / ${a.bedLabel}`,
      admitted: a.status === AdmissionStatus.ADMITTED,
    };
  }

  private patientOf(actor: PartnerActor, t: BloodTransfusionDocument) {
    return this.bedside(actor, {
      bagNo: t.bagNo,
      ...(t.otCaseId
        ? { otCaseId: t.otCaseId.toString() }
        : { admissionId: t.admissionId?.toString() }),
    });
  }

  /** Cross-match and component fee on the inpatient bill, or why there is none. */
  private async bill(
    actor: PartnerActor,
    patient: Patient,
    unit: BloodUnitDocument,
    crossMatched: boolean,
  ): Promise<{ billed: BilledLine[]; notBilledReason?: string }> {
    if (!patient.admissionId)
      return {
        billed: [],
        notBilledReason: 'No inpatient stay: bill it at the desk',
      };
    const settings = await this.stock.settings(actor.provider._id);
    const lines = [
      ...(crossMatched
        ? [
            {
              name: 'Cross-match',
              category: 'investigation',
              price: settings.crossMatchFee,
            },
          ]
        : []),
      {
        name: `${COMPONENT_LABEL[unit.component]} ${unit.group}`,
        category: 'consumable',
        price: this.stock.priceOf(settings, unit.component),
      },
    ].filter((l) => l.price > 0);
    if (!lines.length)
      return {
        billed: [],
        notBilledReason: 'No price is set in Blood Bank Settings',
      };
    try {
      await this.charges.addBloodLines(
        actor,
        patient.admissionId,
        unit.bagNo,
        lines,
      );
    } catch {
      // The transfusion is running; a billing problem must not undo it.
      return {
        billed: [],
        notBilledReason: "Couldn't be added to the bill: add it by hand",
      };
    }
    this.live.publish(actor.provider._id, 'billing', 'wards');
    return {
      billed: lines.map((l) => ({ name: l.name, amount: l.price })),
    };
  }

  /** Into the patient's vitals chart too, where the early-warning score reads them. */
  private async chart(
    actor: PartnerActor,
    patient: Patient,
    v: TransfusionVitalsDto,
  ) {
    if (!patient.admitted || !patient.admissionId) return;
    await this.telemetry
      .recordVitals(actor, patient.admissionId.toString(), v)
      .catch(() => undefined);
  }

  private needVitals(v: TransfusionVitalsDto) {
    if ([v.hr, v.systolic, v.diastolic, v.tempC].some((x) => x === undefined))
      throw new BadRequestException(
        'Enter the pulse, blood pressure and temperature',
      );
  }

  private reading(
    phase: VitalPhase,
    v: TransfusionVitalsDto,
    actor: PartnerActor,
  ) {
    const { hr, spo2, rr, systolic, diastolic, tempC } = v;
    return {
      phase,
      at: new Date(),
      byName: actor.member.fullName,
      hr,
      spo2,
      rr,
      systolic,
      diastolic,
      tempC,
    };
  }

  private async warnBloodBank(
    actor: PartnerActor,
    t: BloodTransfusionDocument,
  ) {
    await this.notifier.emit(actor.provider._id, {
      trigger: PartnerTrigger.BLOOD_REACTION,
      title: `Transfusion reaction — bag ${t.bagNo}`,
      message: `${t.patientName}, ${t.location}: ${t.reaction}. Keep the bag, and repeat the group and cross-match (${t.requestNo}).`,
      safeMessage: `A reaction was reported for blood request ${t.requestNo}. Open the Blood Bank.`,
      route: '/partner/blood-bank',
      params: { tab: 'billing' },
      data: { transfusionId: t.id },
      excludeUserId: actor.userId,
    });
  }

  private flag(actor: PartnerActor, c: Check, bagNo: string) {
    return this.requests.mismatch(
      actor,
      c.request,
      bagCode(bagNo),
      c.problems.join('. '),
      `the bedside check for ${c.patient.admissionNo ?? c.patient.otCaseNo ?? 'a patient'}`,
    );
  }

  private async running(actor: PartnerActor, id: string) {
    const t = Types.ObjectId.isValid(id)
      ? await this.transfusionModel
          .findOne({ _id: id, providerId: actor.provider._id })
          .exec()
      : null;
    if (!t) throw new NotFoundException('Transfusion not found');
    if (t.endedAt)
      throw new ConflictException('This transfusion has already ended');
    return t;
  }

  private out(t: BloodTransfusionDocument) {
    const iso = (d?: Date) => d?.toISOString() ?? null;
    return {
      id: t.id,
      requestNo: t.requestNo,
      bagNo: t.bagNo,
      componentLabel: COMPONENT_LABEL[t.component],
      bagGroup: t.bagGroup,
      patientGroup: t.patientGroup,
      admissionId: t.admissionId?.toString() ?? null,
      admissionNo: t.admissionNo ?? null,
      otCaseId: t.otCaseId?.toString() ?? null,
      otCaseNo: t.otCaseNo ?? null,
      patientName: t.patientName,
      location: t.location,
      startedAt: t.startedAt.toISOString(),
      startedByName: t.startedByName ?? null,
      checkedWith: t.checkedWith ?? null,
      finishBy: t.issuedAt
        ? new Date(t.issuedAt.getTime() + FINISH_WITHIN).toISOString()
        : null,
      endedAt: iso(t.endedAt),
      endedByName: t.endedByName ?? null,
      outcome: t.outcome ?? null,
      volumeMl: t.volumeMl ?? null,
      reaction: t.reaction ?? null,
      vitals: t.vitals.map((v) => ({
        phase: v.phase,
        at: v.at.toISOString(),
        byName: v.byName ?? null,
        hr: v.hr ?? null,
        spo2: v.spo2 ?? null,
        rr: v.rr ?? null,
        systolic: v.systolic ?? null,
        diastolic: v.diastolic ?? null,
        tempC: v.tempC ?? null,
      })),
      billed: t.billed.map((b) => ({ name: b.name, amount: b.amount })),
      notBilledReason: t.notBilledReason ?? null,
    };
  }

  private record(
    actor: PartnerActor,
    t: BloodTransfusionDocument,
    label: string,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_BLOOD_BANK,
      targetType: 'BloodTransfusion',
      targetId: t.id,
      metadata: {
        providerId: actor.provider.id,
        ...(t.patientId && { patientId: t.patientId.toString() }),
        label,
      },
      ipAddress: actor.ip,
    });
  }
}
