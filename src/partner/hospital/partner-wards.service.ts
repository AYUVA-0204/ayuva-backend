import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { buildSafeRegex } from '../../common/utils/regex.util';
import { LiveBus } from '../../common/live/live-bus.service';
import { PartnerActor } from '../rbac/partner-perm.guard';
import { PartnerNotifierService } from '../notify/partner-notifier.service';
import { PartnerTrigger } from '../notify/partner-triggers';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import { PartnerPatientsService } from '../clinical/partner-patients.service';
import { PartnerDeskService } from '../clinical/partner-desk.service';
import { PartnerSafetyService } from '../clinical/partner-safety.service';
import {
  MemberStatus,
  PartnerMember,
  PartnerMemberDocument,
} from '../staff/schemas/partner-member.schema';
import {
  BedStatus,
  Ward,
  WardDocument,
  WardGender,
} from './schemas/ward.schema';
import {
  AdmissionDocument,
  AdmissionStatus,
  PartnerAdmission,
} from './schemas/admission.schema';
import { dayKey } from './clock';
import { PartnerCapacityService } from './partner-capacity.service';
import { PartnerClaimsService } from './partner-claims.service';
import { PartnerBillPaymentsService } from './partner-bill-payments.service';
import { PartnerVisitsService } from '../visits/partner-visits.service';
import { PartnerErService } from './partner-er.service';
import { PartnerCaseFileService } from './partner-case-file.service';
import {
  AddBedsDto,
  AdmissionsQueryDto,
  AdmitDto,
  CreateWardDto,
  DischargeDto,
  SaveWardLayoutDto,
  SetDietDto,
  TransferDto,
  UpdateWardDto,
} from './dto/hospital.dto';

/** "A-" → A-1, A-2…; "Ward-A-01" → Ward-A-01, Ward-A-02…: a number at the end is where the beds start. */
export function bedLabels(prefix: string, count: number): string[] {
  const [, stem, digits] = /^(.*?)(\d*)$/.exec(prefix)!;
  const start = digits ? Number(digits) : 1;
  return Array.from({ length: count }, (_, i) => {
    const n = String(start + i);
    return `${stem}${digits.startsWith('0') ? n.padStart(digits.length, '0') : n}`;
  });
}

/** The expected discharge is a calendar day at the hospital: the admission day itself is allowed. */
export function assertDischargeAfterAdmission(expected: Date, admitted: Date) {
  if (dayKey(expected) < dayKey(admitted))
    throw new BadRequestException(
      "Expected discharge can't be before the admission date",
    );
}

/** Inpatient / Ward Management: bed board, admissions, transfers and discharges. */
@Injectable()
export class PartnerWardsService {
  constructor(
    @InjectModel(Ward.name) private readonly wardModel: Model<WardDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(PartnerMember.name)
    private readonly memberModel: Model<PartnerMemberDocument>,
    private readonly patients: PartnerPatientsService,
    private readonly desk: PartnerDeskService,
    private readonly safety: PartnerSafetyService,
    private readonly documents: PartnerDocumentsService,
    private readonly notifier: PartnerNotifierService,
    private readonly audit: AuditLogService,
    private readonly capacity: PartnerCapacityService,
    private readonly claims: PartnerClaimsService,
    private readonly receipts: PartnerBillPaymentsService,
    private readonly visits: PartnerVisitsService,
    private readonly er: PartnerErService,
    private readonly caseFile: PartnerCaseFileService,
    private readonly live: LiveBus,
  ) {}

  /** After anything that moves a bed's numbers: capacity alerts, then live screens. */
  private async afterBedChange(actor: PartnerActor) {
    await this.capacity.check(actor);
    this.live.publish(actor.provider._id, 'wards', 'census');
  }

  // ── Wards & beds ──────────────────────────────────────────────────────────

  async listWards(actor: PartnerActor) {
    const [wards, admitted] = await Promise.all([
      this.wardModel
        .find({ providerId: actor.provider._id })
        .sort({ name: 1 })
        .exec(),
      this.admissionModel
        .find({
          providerId: actor.provider._id,
          status: AdmissionStatus.ADMITTED,
        })
        .exec(),
    ]);
    const byId = new Map(admitted.map((a) => [a.id, a]));
    return wards.map((w) => this.wardResponse(w, byId));
  }

  async createWard(actor: PartnerActor, dto: CreateWardDto) {
    if (
      await this.wardModel.exists({
        providerId: actor.provider._id,
        name: dto.name.trim(),
      })
    ) {
      throw new ConflictException('A ward with this name already exists');
    }
    const prefix =
      dto.bedPrefix ??
      `${dto.name
        .trim()
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .toUpperCase()
        .slice(0, 3)}-`;
    const ward = await this.wardModel.create({
      providerId: actor.provider._id,
      name: dto.name.trim(),
      department: dto.department,
      type: dto.type ?? 'general',
      floor: dto.floor,
      genderPolicy: dto.genderPolicy ?? WardGender.MIXED,
      dailyRate: dto.dailyRate || undefined,
      bedTaxPct: dto.bedTaxPct || undefined,
      beds: bedLabels(prefix, dto.bedCount).map((label) => ({
        label,
        status: BedStatus.AVAILABLE,
      })),
    });
    await this.recordWard(actor, ward, {
      change: 'ward_created',
      beds: dto.bedCount,
      type: ward.type,
      genderPolicy: ward.genderPolicy,
    });
    await this.afterBedChange(actor);
    return this.wardResponse(ward, new Map());
  }

  async updateWard(actor: PartnerActor, id: string, dto: UpdateWardDto) {
    const { bedCapacity, ...fields } = dto;
    let ward = await this.loadWard(actor, id);
    const before = ward.beds.length;
    const remove =
      bedCapacity !== undefined && bedCapacity < before
        ? this.freeBedsToRemove(ward, before - bedCapacity)
        : [];
    for (const [k, v] of Object.entries(fields))
      if (v !== undefined) ward.set(k, v);
    if (bedCapacity !== undefined && bedCapacity > before)
      this.appendBeds(ward, bedCapacity - before);
    await ward.save();
    if (remove.length) {
      // Pulled atomically, re-checking status, in case a bed was taken meanwhile.
      await this.wardModel.updateOne(
        { _id: ward._id },
        {
          $pull: {
            beds: {
              _id: { $in: remove },
              status: { $nin: [BedStatus.OCCUPIED, BedStatus.RESERVED] },
            },
          },
        },
      );
      ward = await this.loadWard(actor, id);
    }
    if (ward.beds.length !== before) {
      await this.recordWard(actor, ward, {
        change: 'capacity_changed',
        beds: { from: before, to: ward.beds.length },
      });
      await this.capacity.check(actor);
    }
    this.live.publish(actor.provider._id, 'wards', 'census');
    return this.wardResponse(ward, await this.admittedMap(actor));
  }

  async addBeds(actor: PartnerActor, id: string, dto: AddBedsDto) {
    const ward = await this.loadWard(actor, id);
    this.appendBeds(ward, dto.count, dto.prefix);
    await ward.save();
    await this.afterBedChange(actor);
    return this.wardResponse(ward, await this.admittedMap(actor));
  }

  async setBedStatus(
    actor: PartnerActor,
    wardId: string,
    bedId: string,
    status: BedStatus,
  ) {
    const ward = await this.loadWard(actor, wardId);
    const bed = ward.beds.find((b) => b._id.toString() === bedId);
    if (!bed) throw new NotFoundException('Bed not found');
    if (bed.status === BedStatus.OCCUPIED)
      throw new BadRequestException(
        'An occupied bed changes only through transfer or discharge',
      );
    bed.status = status;
    await ward.save();
    this.live.publish(actor.provider._id, 'wards', 'census');
    return this.wardResponse(ward, await this.admittedMap(actor));
  }

  /** Saves where each bed sits on the floor plan. No positions means automatic placement. */
  async saveLayout(actor: PartnerActor, id: string, dto: SaveWardLayoutDto) {
    const ward = await this.loadWard(actor, id);
    const byId = new Map(ward.beds.map((b) => [b._id.toString(), b]));
    const cells = new Set<string>();
    for (const p of dto.beds) {
      if (!byId.has(p.id)) throw new NotFoundException('Bed not found');
      if (p.x >= dto.cols)
        throw new BadRequestException('A bed is outside the floor plan');
      const cell = `${p.x},${p.y}`;
      if (cells.has(cell))
        throw new BadRequestException('Two beds cannot share one position');
      cells.add(cell);
    }
    const positions = new Map(dto.beds.map((p) => [p.id, p]));
    for (const [bedId, bed] of byId) {
      const p = positions.get(bedId);
      bed.x = p?.x;
      bed.y = p?.y;
    }
    ward.layoutCols = dto.beds.length ? dto.cols : undefined;
    await ward.save();
    await this.recordWard(actor, ward, { change: 'floor_plan_arranged' });
    this.live.publish(actor.provider._id, 'wards');
    return this.wardResponse(ward, await this.admittedMap(actor));
  }

  async removeWard(actor: PartnerActor, id: string) {
    const ward = await this.loadWard(actor, id);
    if (ward.beds.some((b) => b.status === BedStatus.OCCUPIED)) {
      throw new BadRequestException(
        'Discharge or transfer every patient before removing this ward',
      );
    }
    await ward.deleteOne();
    await this.recordWard(actor, ward, { change: 'ward_removed' });
    await this.afterBedChange(actor);
    return { id, removed: true };
  }

  // ── Admissions ────────────────────────────────────────────────────────────

  async listAdmissions(actor: PartnerActor, q: AdmissionsQueryDto) {
    const filter: Record<string, unknown> = { providerId: actor.provider._id };
    if (q.status) filter.status = q.status;
    if (q.wardId) filter.wardId = new Types.ObjectId(q.wardId);
    if (q.q?.trim()) {
      const re = buildSafeRegex(q.q);
      filter.$or = [
        { patientName: re },
        { admissionNo: re },
        { department: re },
      ];
    }
    const rows = await this.admissionModel
      .find(filter)
      .sort({ admittedAt: -1 })
      .limit(300)
      .exec();
    const claims = await this.claims.latestByAdmission(
      actor.provider._id,
      rows.map((a) => a._id),
    );
    return rows.map((a) => this.admissionResponse(a, claims.get(a.id) ?? null));
  }

  /** Who was admitted and when, for billing staff, who can't open the wards. */
  async stays(actor: PartnerActor) {
    const rows = await this.admissionModel
      .find({ providerId: actor.provider._id })
      .sort({ admittedAt: -1 })
      .limit(300)
      .select('admissionNo patientId patientName status')
      .exec();
    return rows.map((a) => ({
      id: a.id as string,
      admissionNo: a.admissionNo,
      patientId: a.patientId?.toString() ?? null,
      patientName: a.patientName,
      status: a.status,
    }));
  }

  async getAdmission(actor: PartnerActor, id: string) {
    const a = await this.loadAdmission(actor, id);
    const claims = await this.claims.latestByAdmission(actor.provider._id, [
      a._id,
    ]);
    return this.admissionResponse(a, claims.get(a.id) ?? null);
  }

  async admit(actor: PartnerActor, dto: AdmitDto) {
    let patientId: Types.ObjectId | undefined;
    let patientName = dto.patientName?.trim();
    if (dto.patientId) {
      const patient = await this.patients.assertLinked(actor, dto.patientId);
      patientId = patient._id;
      patientName = patient.fullName;
      await this.assertNotAdmitted(actor, patientId);
    }
    if (!patientName)
      throw new BadRequestException(
        'Choose a linked patient or enter the walk-in patient’s name',
      );
    const attending = dto.attendingMemberId
      ? await this.activeMember(actor, dto.attendingMemberId)
      : undefined;
    this.assertWardAdmits(await this.loadWard(actor, dto.wardId), dto.gender);
    const visit = dto.appointmentId
      ? await this.visits.forAdmission(actor, dto.appointmentId, patientId)
      : null;
    const emergency = dto.erVisitId
      ? await this.er.forAdmission(actor, dto.erVisitId)
      : null;

    const admissionId = new Types.ObjectId();
    const admittedAt = new Date();
    if (dto.expectedDischargeAt)
      assertDischargeAfterAdmission(
        new Date(dto.expectedDischargeAt),
        admittedAt,
      );
    const ward = await this.claimBed(actor, dto.wardId, dto.bedId, admissionId);
    const bed = ward.beds.find((b) => b._id.toString() === dto.bedId)!;
    let admission: AdmissionDocument;
    try {
      // A walk-in gets a patient record too, so the stay is on their timeline.
      // An unidentified emergency patient gets theirs once they have a name.
      if (!patientId && !emergency?.unidentified) {
        const record = emergency?.patientId
          ? { patientId: emergency.patientId, created: false }
          : await this.desk.ensureRecord(actor, {
              fullName: patientName,
              phone: dto.patientPhone,
              age: dto.age,
              gender: dto.gender,
            });
        patientId = record.patientId;
        if (!record.created) await this.assertNotAdmitted(actor, patientId);
      }
      // Before the admission exists, so prescribing checks never miss it.
      if (patientId && dto.allergies?.trim())
        await this.safety.recordStatedAllergies(
          actor,
          patientId,
          dto.allergies,
        );
      admission = await this.admissionModel.create({
        _id: admissionId,
        admissionNo: await this.newNumber(),
        providerId: actor.provider._id,
        patientId,
        patientName,
        patientPhone: dto.patientPhone,
        age: dto.age,
        gender: dto.gender,
        wardId: ward._id,
        wardName: ward.name,
        bedId: bed._id,
        bedLabel: bed.label,
        department: dto.department ?? ward.department,
        attendingMemberId: attending?._id,
        attendingName: attending?.fullName,
        reason: dto.reason ?? '',
        allergies: dto.allergies || undefined,
        admissionType: dto.admissionType ?? 'planned',
        mlcDetails:
          dto.admissionType === 'mlc' ? dto.mlcDetails || undefined : undefined,
        stay: [this.stayBed(ward, bed.label, admittedAt)],
        admittedAt,
        expectedDischargeAt: dto.expectedDischargeAt
          ? new Date(dto.expectedDischargeAt)
          : undefined,
        admittedByName: actor.member.fullName,
        appointmentId: visit?._id,
      });
    } catch (err) {
      await this.releaseBed(ward._id, bed._id, BedStatus.AVAILABLE);
      throw err;
    }
    await this.notifyChange(
      actor,
      admission,
      'Patient admitted',
      `${admission.patientName} admitted to ${admission.wardName} / ${admission.bedLabel}${admission.department ? ` (${admission.department})` : ''}.`,
      attending,
    );
    await this.recordAdmission(actor, admission, {
      change: 'admitted',
      ward: admission.wardName,
      bed: admission.bedLabel,
      ...(admission.admissionType !== 'planned' && {
        type: admission.admissionType,
      }),
    });
    if (visit) await this.visits.carryToWard(actor, visit, admission._id);
    if (emergency) await this.er.carryToWard(actor, emergency, admission);
    if (dto.vitals && !visit && !emergency) {
      await this.caseFile.seedInitialVitals(
        actor,
        admission._id,
        dto.vitals,
        actor.member.fullName,
      );
    }
    const deposit = dto.deposit
      ? await this.receipts.create(actor, {
          admissionId: admission.id,
          description: 'Advance deposit',
          parts: [
            {
              method: dto.deposit.method as never,
              amount: dto.deposit.amount,
              reference: dto.deposit.reference,
            },
          ],
        })
      : null;
    await this.afterBedChange(actor);
    return {
      ...this.admissionResponse(admission),
      depositReceiptNo: deposit?.receiptNo ?? null,
    };
  }

  /** What the patient may eat. The bed board shows it so nobody is fed before a scan or an operation. */
  async setDiet(actor: PartnerActor, id: string, dto: SetDietDto) {
    const admission = await this.loadAdmission(actor, id);
    if (admission.status !== AdmissionStatus.ADMITTED)
      throw new BadRequestException('This patient is already discharged');
    admission.diet = {
      type: dto.type,
      note: dto.note || undefined,
      until: dto.until ? new Date(dto.until) : undefined,
      at: new Date(),
      byName: actor.member.fullName,
    };
    await admission.save();
    await this.recordAdmission(actor, admission, { change: 'diet', diet: dto.type });
    this.live.publish(actor.provider._id, 'wards');
    return this.admissionResponse(admission);
  }

  async transfer(actor: PartnerActor, id: string, dto: TransferDto) {
    const admission = await this.loadAdmission(actor, id);
    if (admission.status !== AdmissionStatus.ADMITTED)
      throw new BadRequestException(
        'Only an admitted patient can be transferred',
      );
    const attending = dto.attendingMemberId
      ? await this.activeMember(actor, dto.attendingMemberId)
      : undefined;
    const sameBed =
      (!dto.wardId && !dto.bedId) ||
      (dto.wardId === admission.wardId.toString() &&
        dto.bedId === admission.bedId.toString());

    if (sameBed) {
      const doctorChanged =
        attending && !admission.attendingMemberId?.equals(attending._id);
      const deptChanged =
        dto.department && dto.department !== admission.department;
      if (!doctorChanged && !deptChanged) {
        throw new BadRequestException(
          'Choose a different bed or a new attending doctor',
        );
      }
      admission.transfers.push({
        at: new Date(),
        fromWardName: admission.wardName,
        fromBedLabel: admission.bedLabel,
        toWardName: admission.wardName,
        toBedLabel: admission.bedLabel,
        fromDepartment: admission.department,
        toDepartment: dto.department ?? admission.department,
        reason:
          dto.reason ||
          (attending ? `Handed over to ${attending.fullName}` : 'Doctor handover'),
        byName: actor.member.fullName,
      });
      if (dto.department) admission.department = dto.department;
      if (attending) {
        admission.attendingMemberId = attending._id;
        admission.attendingName = attending.fullName;
      }
      await admission.save();
      await this.notifyChange(
        actor,
        admission,
        'Doctor handover',
        `${admission.patientName} (${admission.wardName} / ${admission.bedLabel}) handed over${attending ? ` to ${attending.fullName}` : ''}${dto.reason ? ` — ${dto.reason}` : ''}.`,
        attending,
      );
      await this.recordAdmission(actor, admission, {
        change: 'doctor_handover',
        ward: admission.wardName,
        bed: admission.bedLabel,
        ...(attending ? { attending: attending.fullName } : {}),
      });
      await this.afterBedChange(actor);
      return this.admissionResponse(admission);
    }

    if (!dto.wardId || !dto.bedId) {
      throw new BadRequestException('Choose both the ward and bed');
    }
    const gender = admission.gender ?? dto.gender;
    this.assertWardAdmits(await this.loadWard(actor, dto.wardId), gender);
    const newWard = await this.claimBed(
      actor,
      dto.wardId,
      dto.bedId,
      admission._id,
    );
    const newBed = newWard.beds.find((b) => b._id.toString() === dto.bedId)!;
    await this.releaseBed(
      admission.wardId,
      admission.bedId,
      BedStatus.CLEANING,
    );

    admission.transfers.push({
      at: new Date(),
      fromWardName: admission.wardName,
      fromBedLabel: admission.bedLabel,
      toWardName: newWard.name,
      toBedLabel: newBed.label,
      fromDepartment: admission.department,
      toDepartment: dto.department ?? admission.department,
      reason: dto.reason,
      byName: actor.member.fullName,
    });
    // From this minute the stay is charged at the new ward's rate.
    if (admission.stay.length)
      admission.stay.push(this.stayBed(newWard, newBed.label, new Date()));
    admission.wardId = newWard._id;
    admission.wardName = newWard.name;
    admission.bedId = newBed._id;
    admission.bedLabel = newBed.label;
    if (gender) admission.gender = gender;
    if (dto.department) admission.department = dto.department;
    if (attending) {
      admission.attendingMemberId = attending._id;
      admission.attendingName = attending.fullName;
    }
    await admission.save();
    await this.notifyChange(
      actor,
      admission,
      'Patient transferred',
      `${admission.patientName} moved to ${admission.wardName} / ${admission.bedLabel}${dto.reason ? ` — ${dto.reason}` : ''}.`,
      attending,
    );
    await this.recordAdmission(actor, admission, {
      change: 'transferred',
      ward: admission.wardName,
      bed: admission.bedLabel,
    });
    await this.afterBedChange(actor);
    return this.admissionResponse(admission);
  }

  async discharge(actor: PartnerActor, id: string, dto: DischargeDto) {
    const admission = await this.loadAdmission(actor, id);
    if (admission.status !== AdmissionStatus.ADMITTED)
      throw new BadRequestException('This patient is already discharged');
    if (dto.approveRelease !== true) {
      throw new BadRequestException(
        'A staff member must approve the discharge before it is released to pharmacy and billing',
      );
    }
    if (dto.sendSummary && !admission.patientId) {
      throw new BadRequestException(
        'Only a patient with an Ayuva account can receive the summary in their vault',
      );
    }
    admission.homeMedicines = await this.caseFile.homeMedicines(
      admission,
      dto.homeMedicines ?? [],
    );
    admission.status = AdmissionStatus.DISCHARGED;
    admission.dischargedAt = new Date();
    admission.dischargeType = dto.type;
    admission.dischargeNote = dto.note ?? '';
    admission.dischargeSignedBy =
      dto.type === 'lama' ? dto.signedBy || undefined : undefined;
    await this.releaseBed(
      admission.wardId,
      admission.bedId,
      BedStatus.CLEANING,
    );

    if (dto.sendSummary && admission.patientId) {
      const pdf = this.documents.dischargeSummaryPdf(
        admission,
        actor.provider,
        await this.documents.brand(actor.provider),
        await this.documents.keyFrames(admission.keyFrames),
      );
      const record = await this.documents.deliverToVault({
        patientId: admission.patientId,
        buffer: pdf,
        fileName: `Discharge summary ${admission.admissionNo} - ${actor.provider.name}.pdf`,
        type: MedicalRecordType.DISCHARGE,
        providerName: actor.provider.name,
        procedureType: 'Discharge summary',
        attendingPhysician: admission.attendingName,
        recordDate: admission.dischargedAt,
        tags: ['discharge-summary'],
        notification: {
          trigger: 'discharge_summary_available',
          title: 'Discharge summary ready',
          message: `${actor.provider.name} added your discharge summary to your Medical Vault.`,
          lockScreenText: 'A new document is in your vault',
        },
      });
      admission.vaultRecordId = record._id;
    }
    await admission.save();
    // The stay's medicines and lab reports follow the summary to the patient's app.
    const sent = dto.sendSummary
      ? await this.caseFile.sendHome(actor, admission)
      : null;
    await this.notifyChange(
      actor,
      admission,
      'Patient discharged',
      `${admission.patientName} discharged from ${admission.wardName} / ${admission.bedLabel}. Bed ${admission.bedLabel} needs cleaning.`,
    );
    await this.recordAdmission(actor, admission, {
      change: 'discharged',
      approvedBy: actor.userId,
      approvedAt: new Date().toISOString(),
      approval: 'Approved AI Length-of-Stay Forecast and Released Discharge Pipeline to Pharmacy/Billing',
      dischargeType: dto.type,
      summarySent: !!admission.vaultRecordId,
      ...(sent && { homeMedicines: sent.medicines, labReports: sent.reports }),
    });
    await this.afterBedChange(actor);
    return { ...this.admissionResponse(admission), sentHome: sent };
  }

  /** Bed census for the hospital dashboard. */
  async census(actor: PartnerActor) {
    const providerId = actor.provider._id;
    const wards = await this.wardModel.find({ providerId }).exec();
    const beds = wards.flatMap((w) => w.beds.map((b) => ({ ward: w, bed: b })));
    const count = (s: BedStatus) =>
      beds.filter((b) => b.bed.status === s).length;
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const since30 = new Date(Date.now() - 30 * 86_400_000);
    const [admittedToday, dischargedToday, recent] = await Promise.all([
      this.admissionModel.countDocuments({
        providerId,
        admittedAt: { $gte: dayStart },
      }),
      this.admissionModel.countDocuments({
        providerId,
        dischargedAt: { $gte: dayStart },
      }),
      this.admissionModel
        .find({ providerId, dischargedAt: { $gte: since30 } })
        .select('admittedAt dischargedAt')
        .lean()
        .exec(),
    ]);
    const stays = recent.map(
      (a) => (a.dischargedAt!.getTime() - a.admittedAt.getTime()) / 86_400_000,
    );
    const total = beds.length;
    const occupied = count(BedStatus.OCCUPIED);
    return {
      totalBeds: total,
      occupied,
      available: count(BedStatus.AVAILABLE),
      cleaning: count(BedStatus.CLEANING),
      maintenance: count(BedStatus.MAINTENANCE),
      reserved: count(BedStatus.RESERVED),
      occupancyRate: total ? Math.round((occupied / total) * 100) : 0,
      admittedToday,
      dischargedToday,
      avgLengthOfStayDays: stays.length
        ? Math.round((stays.reduce((a, b) => a + b, 0) / stays.length) * 10) /
          10
        : null,
      byWard: wards.map((w) => ({
        wardId: w.id,
        name: w.name,
        department: w.department ?? null,
        type: w.type,
        genderPolicy: w.genderPolicy ?? WardGender.MIXED,
        total: w.beds.length,
        occupied: w.beds.filter((b) => b.status === BedStatus.OCCUPIED).length,
        available: w.beds.filter((b) => b.status === BedStatus.AVAILABLE)
          .length,
      })),
      capacityWarnings: await this.capacity.warnings(
        providerId,
        wards.map((w) => ({
          id: w.id,
          name: w.name,
          type: w.type,
          beds: w.beds,
        })),
      ),
    };
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  /**
   * Male and female wards take only that gender, and need it recorded; mixed
   * wards take anyone. "Other" isn't refused anywhere — the care team decides.
   */
  private assertWardAdmits(ward: WardDocument, recorded: string | undefined) {
    // Some records say "Male", some "male".
    const gender = recorded?.toLowerCase();
    const policy = ward.genderPolicy ?? WardGender.MIXED;
    if (policy === WardGender.MIXED) return;
    if (!gender)
      throw new BadRequestException(
        `${ward.name} is a ${policy} ward — record the patient's gender to admit them here`,
      );
    const fits =
      gender === 'other' ||
      (gender === 'male'
        ? policy === WardGender.MALE
        : policy === WardGender.FEMALE);
    if (!fits)
      throw new BadRequestException(
        `${ward.name} is a ${policy}-only ward — choose a ${gender} or mixed ward`,
      );
  }

  private async assertNotAdmitted(
    actor: PartnerActor,
    patientId: Types.ObjectId,
  ) {
    if (
      await this.admissionModel.exists({
        providerId: actor.provider._id,
        patientId,
        status: AdmissionStatus.ADMITTED,
      })
    )
      throw new ConflictException('This patient is already admitted');
  }

  private stayBed(ward: WardDocument, bedLabel: string, from: Date) {
    return {
      from,
      wardName: ward.name,
      bedLabel,
      dailyRate: ward.dailyRate ?? 0,
      taxPct: ward.bedTaxPct ?? 0,
    };
  }

  /** Appends `count` available beds, continuing the ward's label numbering. */
  private appendBeds(ward: WardDocument, count: number, prefix?: string) {
    const first = ward.beds[0]?.label ?? 'B-1';
    const digits = /\d*$/.exec(first)![0];
    const p = prefix ?? first.slice(0, first.length - digits.length);
    const used = new Set(ward.beds.map((b) => b.label));
    let n = ward.beds.length;
    for (let added = 0; added < count;) {
      n += 1;
      const label = `${p}${digits.startsWith('0') ? String(n).padStart(digits.length, '0') : n}`;
      if (used.has(label)) continue;
      ward.beds.push({
        _id: new Types.ObjectId(),
        label,
        status: BedStatus.AVAILABLE,
      });
      added += 1;
    }
  }

  /** The newest `count` beds that can go: never an occupied or reserved one. */
  private freeBedsToRemove(ward: WardDocument, count: number) {
    const free = ward.beds.filter(
      (b) => b.status !== BedStatus.OCCUPIED && b.status !== BedStatus.RESERVED,
    );
    if (free.length < count)
      throw new BadRequestException(
        `Only ${free.length} of ${ward.name}'s beds are free to remove — discharge or move patients first`,
      );
    return free.slice(-count).map((b) => b._id);
  }

  /** Atomically flips an available/reserved bed to occupied — two admissions can never win one bed. */
  private async claimBed(
    actor: PartnerActor,
    wardId: string,
    bedId: string,
    admissionId: Types.ObjectId,
  ): Promise<WardDocument> {
    if (!Types.ObjectId.isValid(wardId) || !Types.ObjectId.isValid(bedId))
      throw new NotFoundException('Bed not found');
    const ward = await this.wardModel.findOneAndUpdate(
      {
        _id: wardId,
        providerId: actor.provider._id,
        beds: {
          $elemMatch: {
            _id: new Types.ObjectId(bedId),
            status: { $in: [BedStatus.AVAILABLE, BedStatus.RESERVED] },
          },
        },
      },
      {
        $set: {
          'beds.$.status': BedStatus.OCCUPIED,
          'beds.$.admissionId': admissionId,
        },
      },
      { returnDocument: 'after' },
    );
    if (!ward)
      throw new ConflictException(
        'That bed is not available — pick another one',
      );
    return ward;
  }

  private releaseBed(
    wardId: Types.ObjectId,
    bedId: Types.ObjectId,
    status: BedStatus,
  ) {
    return this.wardModel
      .updateOne(
        { _id: wardId, 'beds._id': bedId },
        {
          $set: { 'beds.$.status': status },
          $unset: { 'beds.$.admissionId': '' },
        },
      )
      .exec();
  }

  private async activeMember(actor: PartnerActor, memberId: string) {
    const m = Types.ObjectId.isValid(memberId)
      ? await this.memberModel.findOne({
          _id: memberId,
          providerId: actor.provider._id,
          status: MemberStatus.ACTIVE,
        })
      : null;
    if (!m)
      throw new BadRequestException(
        'That staff member is not active in your hospital',
      );
    return m;
  }

  private async loadWard(actor: PartnerActor, id: string) {
    const ward = Types.ObjectId.isValid(id)
      ? await this.wardModel.findOne({
          _id: id,
          providerId: actor.provider._id,
        })
      : null;
    if (!ward) throw new NotFoundException('Ward not found');
    return ward;
  }

  private async loadAdmission(actor: PartnerActor, id: string) {
    const a = Types.ObjectId.isValid(id)
      ? await this.admissionModel.findOne({
          _id: id,
          providerId: actor.provider._id,
        })
      : null;
    if (!a) throw new NotFoundException('Admission not found');
    return a;
  }

  private async admittedMap(actor: PartnerActor) {
    const admitted = await this.admissionModel
      .find({
        providerId: actor.provider._id,
        status: AdmissionStatus.ADMITTED,
      })
      .exec();
    return new Map(admitted.map((a) => [a.id, a]));
  }

  private async newNumber() {
    const day = new Date().toISOString().slice(2, 10).replace(/-/g, '');
    for (let i = 0; i < 5; i++) {
      const candidate = `ADM-${day}-${randomBytes(2).toString('hex').toUpperCase()}`;
      if (!(await this.admissionModel.exists({ admissionNo: candidate })))
        return candidate;
    }
    throw new Error('Could not allocate an admission number');
  }

  private async notifyChange(
    actor: PartnerActor,
    a: AdmissionDocument,
    title: string,
    message: string,
    attending?: PartnerMemberDocument,
  ) {
    await this.notifier.emit(actor.provider._id, {
      trigger: PartnerTrigger.ADMISSION_UPDATE,
      title,
      message,
      safeMessage: `${title} (${a.admissionNo}).`,
      route: '/partner/wards',
      params: { admissionId: a.id },
      data: {
        admissionId: a.id,
        admissionNo: a.admissionNo,
        status: a.status,
        ward: a.wardName,
        bed: a.bedLabel,
      },
      memberIds: attending
        ? [attending.id]
        : a.attendingMemberId
          ? [a.attendingMemberId.toString()]
          : [],
      excludeUserId: actor.userId,
    });
  }

  private recordWard(
    actor: PartnerActor,
    ward: WardDocument,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_ADMISSION_UPDATE,
      targetType: 'Ward',
      targetId: ward.id,
      metadata: {
        providerId: actor.provider.id,
        label: ward.name,
        ...metadata,
      },
      ipAddress: actor.ip,
    });
  }

  private recordAdmission(
    actor: PartnerActor,
    a: AdmissionDocument,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_ADMISSION_UPDATE,
      targetType: 'PartnerAdmission',
      targetId: a.id,
      metadata: {
        providerId: actor.provider.id,
        ...(a.patientId && { patientId: a.patientId.toString() }),
        label: a.admissionNo,
        ...metadata,
      },
      ipAddress: actor.ip,
    });
  }

  private wardResponse(
    w: WardDocument,
    admittedById: Map<string, AdmissionDocument>,
  ) {
    return {
      id: w.id,
      name: w.name,
      department: w.department ?? null,
      type: w.type,
      floor: w.floor ?? null,
      genderPolicy: w.genderPolicy ?? WardGender.MIXED,
      dailyRate: w.dailyRate ?? null,
      bedTaxPct: w.bedTaxPct ?? 0,
      layoutCols: w.layoutCols ?? null,
      beds: w.beds.map((b) => {
        const a = b.admissionId
          ? admittedById.get(b.admissionId.toString())
          : undefined;
        return {
          id: b._id.toString(),
          label: b.label,
          status: b.status,
          x: b.x ?? null,
          y: b.y ?? null,
          admission: a
            ? {
                id: a.id,
                admissionNo: a.admissionNo,
                patientName: a.patientName,
                admittedAt: a.admittedAt.toISOString(),
                expectedDischargeAt: a.expectedDischargeAt?.toISOString() ?? null,
                attendingName: a.attendingName ?? null,
                department: a.department ?? null,
                admissionType: a.admissionType ?? 'planned',
                diet: this.dietView(a),
              }
            : null,
        };
      }),
    };
  }

  private dietView(a: AdmissionDocument) {
    return a.diet
      ? {
          type: a.diet.type,
          note: a.diet.note ?? null,
          until: a.diet.until?.toISOString() ?? null,
          at: a.diet.at.toISOString(),
          byName: a.diet.byName ?? null,
        }
      : null;
  }

  admissionResponse(
    a: AdmissionDocument,
    insurance: {
      claimNo: string;
      status: string;
      claimType: string;
      payer: string;
      cleared: boolean;
    } | null = null,
  ) {
    return {
      id: a.id,
      admissionNo: a.admissionNo,
      patientId: a.patientId?.toString() ?? null,
      patientName: a.patientName,
      patientPhone: a.patientPhone ?? null,
      age: a.age ?? null,
      gender: a.gender ?? null,
      wardId: a.wardId.toString(),
      wardName: a.wardName,
      bedId: a.bedId.toString(),
      bedLabel: a.bedLabel,
      department: a.department ?? null,
      attending: a.attendingMemberId
        ? { id: a.attendingMemberId.toString(), name: a.attendingName ?? '' }
        : null,
      reason: a.reason,
      admissionType: a.admissionType ?? 'planned',
      mlcDetails: a.mlcDetails ?? null,
      diet: this.dietView(a),
      admittedAt: a.admittedAt.toISOString(),
      expectedDischargeAt: a.expectedDischargeAt?.toISOString() ?? null,
      status: a.status,
      dischargedAt: a.dischargedAt?.toISOString() ?? null,
      dischargeType: a.dischargeType ?? null,
      dischargeNote: a.dischargeNote,
      summarySent: !!a.vaultRecordId,
      lengthOfStayDays: Math.max(
        0,
        Math.round(
          (((a.dischargedAt ?? new Date()).getTime() - a.admittedAt.getTime()) /
            86_400_000) *
            10,
        ) / 10,
      ),
      transfers: a.transfers.map((t) => ({
        at: t.at.toISOString(),
        from: `${t.fromWardName} / ${t.fromBedLabel}`,
        to: `${t.toWardName} / ${t.toBedLabel}`,
        reason: t.reason ?? null,
        byName: t.byName ?? null,
      })),
      admittedByName: a.admittedByName ?? null,
      // The latest insurance claim: tells the discharge desk if the patient is cleared.
      // Picked field by field so claim amounts never reach ward staff.
      insurance: insurance
        ? {
            claimNo: insurance.claimNo,
            status: insurance.status,
            claimType: insurance.claimType,
            payer: insurance.payer,
            cleared: insurance.cleared,
          }
        : null,
    };
  }
}
