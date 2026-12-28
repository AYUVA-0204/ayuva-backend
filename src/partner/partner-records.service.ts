import { PartnerPreVisitService } from './clinical/partner-pre-visit.service';
import { ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ShareGrant, ShareGrantDocument } from '../core/sharing/schemas/share-grant.schema';
import { describeScope, grantRecordFilter } from '../core/sharing/share-scope';
import {
  ShareOrganisation,
  ShareOrganisationDocument,
} from '../core/sharing/schemas/share-organisation.schema';
import { AccessLog, AccessLogDocument } from '../core/sharing/schemas/access-log.schema';
import {
  MedicalRecord,
  MedicalRecordDocument,
  recordSystemFileName,
  recordTitle,
} from '../core/records/schemas/medical-record.schema';
import { User, UserDocument } from '../core/users/schemas/user.schema';
import {
  AppointmentDocument,
} from '../core/appointments/schemas/appointment.schema';
import { AppointmentSlotDocument } from '../core/providers/schemas/appointment-slot.schema';
import { StorageService } from '../storage/storage.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditAction } from '../audit-log/schemas/audit-log.schema';
import { PartnerContextService } from './partner-context.service';

/**
 * P04 — Report Vault sharing from the partner side. A partner only ever sees
 * records the patient explicitly granted (active, unexpired, unrevoked), and
 * every view/download is logged against the authenticated partner.
 */
@Injectable()
export class PartnerRecordsService {
  constructor(
    @InjectModel(ShareGrant.name) private readonly grantModel: Model<ShareGrantDocument>,
    @InjectModel(ShareOrganisation.name) private readonly orgModel: Model<ShareOrganisationDocument>,
    @InjectModel(AccessLog.name) private readonly logModel: Model<AccessLogDocument>,
    @InjectModel(MedicalRecord.name) private readonly recordModel: Model<MedicalRecordDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly storage: StorageService,
    private readonly audit: AuditLogService,
    private readonly context: PartnerContextService,
    // Optional for hand-built test modules.
    @Optional() private readonly preVisitSvc?: PartnerPreVisitService,
  ) {}

  async listShares(userId: string) {
    const provider = await this.context.requireLive(userId);
    const grants = await this.activeGrants(provider.id);
    return this.toShares(grants);
  }

  async recentShares(providerId: string, limit: number) {
    const grants = await this.activeGrants(providerId, limit);
    return this.toShares(grants);
  }

  async getShare(userId: string, grantId: string) {
    const provider = await this.context.requireLive(userId);
    const grant = await this.getActiveGrantOrThrow(provider.id, grantId);
    const partner = await this.userModel.findById(userId).select('fullName').exec();

    // Resolved live from the grant's scope, always pinned to the granting patient.
    const records = await this.recordModel
      .find(grantRecordFilter(grant))
      .sort({ recordDate: -1, uploadedAt: -1 })
      .exec();

    grant.accessCount += 1;
    grant.lastAccessedAt = new Date();
    await grant.save();
    await this.logModel.create({
      userId: grant.userId,
      grantId: grant.id,
      organisationName: grant.organisationName,
      recordTitle: `${records.length} record(s)`,
      action: 'viewed',
      viewerUserId: new Types.ObjectId(userId),
      viewerName: partner?.fullName,
    });

    const [share] = await this.toShares([grant]);
    return {
      ...share,
      recordCount: records.length,
      records: records.map((r) => ({
        id: r.id,
        // Partners see the system name; the device filename stays in the patient's vault.
        title: recordSystemFileName(r),
        type: r.type,
        kind: r.kind,
        providerName: r.providerName,
        recordDate: (r.recordDate ?? r.uploadedAt)?.toISOString(),
        uploadedAt: r.uploadedAt?.toISOString(),
      })),
    };
  }

  /** The record, if it falls inside this login's active share now (for issuing a view key). */
  async assertRecordInShare(userId: string, grantId: string, recordId: string) {
    const provider = await this.context.requireLive(userId);
    const grant = await this.getActiveGrantOrThrow(provider.id, grantId);
    // The record must fall inside the grant's scope now (rolling windows move, records get deleted).
    const record = Types.ObjectId.isValid(recordId)
      ? await this.recordModel.findOne({
          $and: [{ _id: new Types.ObjectId(recordId) }, grantRecordFilter(grant)],
        })
      : null;
    if (!record) throw new ForbiddenException('This record was not shared with you');
    return { grant, record };
  }

  /** Decrypts and returns one granted record file; logged as a download. */
  async downloadRecord(userId: string, grantId: string, recordId: string) {
    const { grant, record } = await this.assertRecordInShare(userId, grantId, recordId);
    const partner = await this.userModel.findById(userId).select('fullName').exec();

    const buffer = await this.storage.read(record.fileRef);
    await this.logModel.create({
      userId: grant.userId,
      grantId: grant.id,
      organisationName: grant.organisationName,
      recordTitle: recordTitle(record),
      action: 'downloaded',
      viewerUserId: new Types.ObjectId(userId),
      viewerName: partner?.fullName,
    });
    await this.audit.record({
      actorId: userId,
      action: AuditAction.PARTNER_RECORD_VIEW,
      targetType: 'MedicalRecord',
      targetId: recordId,
      metadata: { grantId, download: true },
    });
    return { buffer, fileName: recordSystemFileName(record) };
  }

  /** Access log: every view attributable to a partner login on this provider's organisations. */
  async accessLog(userId: string) {
    const provider = await this.context.requireLive(userId);
    const orgIds = await this.orgIds(provider.id);
    const grants = await this.grantModel
      .find({ organisationId: { $in: orgIds } })
      .select('_id')
      .exec();
    const logs = await this.logModel
      .find({ grantId: { $in: grants.map((g) => g.id) }, viewerUserId: { $exists: true } })
      .sort({ occurredAt: -1 })
      .limit(200)
      .exec();
    return logs.map((l) => ({
      id: l.id,
      grantId: l.grantId,
      recordTitle: l.recordTitle,
      action: l.action,
      viewerName: l.viewerName,
      viewerUserId: l.viewerUserId?.toString(),
      occurredAt: (l.occurredAt ?? new Date()).toISOString(),
    }));
  }

  /** Shape appointments for partner screens (patient name + count of records they shared). */
  async describeAppointments(
    appointments: AppointmentDocument[],
    slotById: Map<string, AppointmentSlotDocument>,
  ) {
    if (appointments.length === 0) return [];
    const patientIds = [
      ...new Set(
        appointments
          .map((a) => a.patientId?.toString())
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const providerId = appointments[0].providerId.toString();
    const [patients, orgIds] = await Promise.all([
      patientIds.length > 0
        ? this.userModel.find({ _id: { $in: patientIds } }).select('fullName').exec()
        : Promise.resolve([]),
      this.orgIds(providerId),
    ]);
    const patientById = new Map(patients.map((p) => [p.id, p.fullName]));
    const grants =
      patientIds.length > 0
        ? await this.grantModel
            .find({
              organisationId: { $in: orgIds },
              userId: { $in: patientIds.map((id) => new Types.ObjectId(id)) },
              status: 'active',
            })
            .exec()
        : [];
    const preVisit = this.preVisitSvc
      ? await this.preVisitSvc.submittedIds(appointments.map((a) => a.id))
      : new Set<string>();
    const sharedByPatient = new Map<string, number>();
    for (const g of grants) {
      if (g.expiresAt && g.expiresAt < new Date()) continue;
      const key = g.userId.toString();
      sharedByPatient.set(key, (sharedByPatient.get(key) ?? 0) + (await this.countInScope(g)));
    }

    return appointments.map((a) => {
      const slot = slotById.get(a.slotId.toString());
      const patientIdStr = a.patientId?.toString() ?? null;
      const patientName =
        a.manualPatient?.name ||
        (patientIdStr ? patientById.get(patientIdStr) : null) ||
        'Patient';
      return {
        id: a.id,
        patientId: patientIdStr,
        patientName,
        isManual: Boolean(a.isManual || a.manualPatient),
        manualPatient: a.manualPatient ?? null,
        date: slot ? slot.date.toISOString().slice(0, 10) : '',
        time: slot?.time ?? '',
        durationMin: slot?.durationMin,
        status: a.status,
        paymentStatus: a.paymentStatus,
        followUpOfId: a.followUpOfId?.toString(),
        rejectionReason: a.rejectionReason,
        sharedRecordCount: patientIdStr ? (sharedByPatient.get(patientIdStr) ?? 0) : 0,
        assignedMemberId: a.assignedMemberId?.toString() ?? null,
        assignedName: a.assignedName ?? null,
        department: a.department ?? null,
        reason: a.reason ?? null,
        arrivedAt: a.arrivedAt?.toISOString() ?? null,
        visitType: a.visitType ?? null,
        walkIn: !!a.walkIn,
        consultMode: a.consultMode ?? 'in_person',
        fee: a.fee ?? null,
        tokenNo: a.tokenNo ?? null,
        vitalsAt: a.vitalsAt?.toISOString() ?? null,
        triagePriority: a.triagePriority ?? 'normal',
        preVisit: preVisit.has(a.id),
      };
    });
  }

  private async orgIds(providerId: string): Promise<string[]> {
    const orgs = await this.orgModel
      .find({ providerId: new Types.ObjectId(providerId) })
      .select('_id')
      .exec();
    return orgs.map((o) => o.id);
  }

  private async activeGrants(providerId: string, limit = 100) {
    const orgIds = await this.orgIds(providerId);
    return this.grantModel
      .find({
        organisationId: { $in: orgIds },
        status: 'active',
        $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }],
      })
      .sort({ grantedAt: -1 })
      .limit(limit)
      .exec();
  }

  private async getActiveGrantOrThrow(providerId: string, grantId: string) {
    if (!Types.ObjectId.isValid(grantId)) throw new NotFoundException('Share not found');
    const grants = await this.activeGrants(providerId, 500);
    const grant = grants.find((g) => g.id === grantId);
    if (!grant) throw new NotFoundException('Share not found or no longer active');
    return grant;
  }

  private countInScope(grant: ShareGrantDocument): Promise<number> {
    return this.recordModel.countDocuments(grantRecordFilter(grant)).exec();
  }

  private async toShares(grants: ShareGrantDocument[]) {
    const users = await this.userModel
      .find({ _id: { $in: grants.map((g) => g.userId) } })
      .select('fullName')
      .exec();
    const nameById = new Map(users.map((u) => [u.id, u.fullName]));
    const counts = await Promise.all(grants.map((g) => this.countInScope(g)));
    return grants.map((g, i) => ({
      id: g.id,
      patientId: g.userId.toString(),
      patientName: nameById.get(g.userId.toString()) ?? 'Patient',
      scopeKind: g.scopeKind,
      scopeLabel: describeScope(g),
      duration: g.duration,
      purpose: g.purpose,
      recordCount: counts[i],
      grantedAt: (g.grantedAt ?? new Date()).toISOString(),
      expiresAt: g.expiresAt?.toISOString(),
      accessCount: g.accessCount,
      lastAccessedAt: g.lastAccessedAt?.toISOString(),
    }));
  }
}
