import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import {
  MedicalRecord,
  MedicalRecordDocument,
  MedicalRecordType,
  RecordStatusEnhanced,
  consentStatusOf,
  recordSystemFileName,
  recordTitle,
} from '../../core/records/schemas/medical-record.schema';
import { RecordsService } from '../../core/records/records.service';
import { describeScope } from '../../core/sharing/share-scope';
import {
  ShareGrant,
  ShareGrantDocument,
} from '../../core/sharing/schemas/share-grant.schema';
import { ReportInterpreterService } from '../../ai/report-interpreter/report-interpreter.service';
import {
  ReportAiStatus,
  ReportInterpretation,
  ReportInterpretationDocument,
  isFromDocument,
} from '../../ai/report-interpreter/schemas/report-interpretation.schema';
import { User, UserDocument } from '../../core/users/schemas/user.schema';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { QueryAdminRecordsDto } from './dto/query-admin-records.dto';
import { AdminRecordResponseDto } from './dto/admin-record-response.dto';
import { buildSafeRegex } from '../../common/utils/regex.util';
import { displayIp } from '../../common/request-context/client-ip';
import {
  AccessLog,
  AccessLogDocument,
} from '../../core/sharing/schemas/access-log.schema';

/** A logged view opens its file for this long, so no file can be fetched without a reason on record. */
const VIEW_OPEN_MS = 10 * 60_000;
const LIST_LIMIT = 200;

const viewRef = (recordId: string) => `admin:${recordId}`;

@Injectable()
export class AdminRecordsService {
  private readonly logger = new Logger(AdminRecordsService.name);

  constructor(
    @InjectModel(MedicalRecord.name)
    private readonly medicalRecordModel: Model<MedicalRecordDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(AccessLog.name)
    private readonly accessLogModel: Model<AccessLogDocument>,
    @InjectModel(ShareGrant.name)
    private readonly grantModel: Model<ShareGrantDocument>,
    @InjectModel(ReportInterpretation.name)
    private readonly interpretationModel: Model<ReportInterpretationDocument>,
    private readonly records: RecordsService,
    private readonly interpreter: ReportInterpreterService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async findAll(query: QueryAdminRecordsDto): Promise<AdminRecordResponseDto[]> {
    const and: QueryFilter<MedicalRecordDocument>[] = [];

    if (query.search) {
      // System file name, patient name or record id — never the device filename.
      const re = buildSafeRegex(query.search);
      const patients = await this.userModel.find({ fullName: re }).select('_id').lean().exec();
      and.push({
        $or: [
          { systemFileName: re },
          { patientId: { $in: patients.map((p) => p._id) } },
          ...(Types.ObjectId.isValid(query.search.trim())
            ? [{ _id: new Types.ObjectId(query.search.trim()) }]
            : []),
        ],
      });
    }
    if (query.type) and.push({ type: query.type });
    if (query.status) and.push({ status: query.status });

    const filter = and.length > 0 ? { $and: and } : {};

    const records = await this.medicalRecordModel
      .find(filter)
      .sort({ uploadedAt: -1 })
      .exec();

    if (records.length === 0) return [];

    const patientIds = [...new Set(records.map((r) => r.patientId))];
    const patients = await this.userModel
      .find({ _id: { $in: patientIds } })
      .select('fullName consent')
      .exec();
    const patientById = new Map(patients.map((p) => [p.id, p]));

    return records.map((r) => this.toResponse(r, patientById.get(r.patientId.toString())));
  }

  async findOne(id: string): Promise<AdminRecordResponseDto> {
    const record = await this.getRecordOrThrow(id);
    const patient = await this.userModel.findById(record.patientId).select('fullName consent').exec();
    return this.toResponse(record, patient ?? undefined);
  }

  /**
   * Refuses work on a record with no valid consent token ("locked"), and
   * leaves an audit entry naming who tried.
   */
  async assertUnlocked(record: MedicalRecordDocument, actorId: string, attempted: string): Promise<void> {
    const patient = await this.userModel.findById(record.patientId).select('consent').lean().exec();
    const consent = consentStatusOf(record, patient?.consent);
    if (consent.status === 'verified') return;
    await this.auditLogService.record({
      actorId,
      action: AuditAction.RECORD_ACCESS_BLOCKED,
      targetType: 'MedicalRecord',
      targetId: record.id,
      metadata: { attempted, reason: consent.detail },
    });
    throw new ForbiddenException(`This record is locked: ${consent.detail.toLowerCase()}.`);
  }

  private toResponse(
    record: MedicalRecordDocument,
    patient?: Pick<UserDocument, 'fullName' | 'consent'>,
  ): AdminRecordResponseDto {
    const consent = consentStatusOf(record, patient?.consent);
    return {
      id: record.id,
      patientId: record.patientId.toString(),
      patientName: patient?.fullName ?? 'Unknown patient',
      type: record.type,
      // The sanitized system name; the device filename never leaves the patient's vault.
      fileName: recordSystemFileName(record),
      uploadedAt: (record.uploadedAt ?? new Date(0)).toISOString(),
      status: record.status ?? RecordStatusEnhanced.UPLOADED,
      aiStatus: record.aiStatus,
      consent: {
        status: consent.status,
        source: consent.source,
        detail: consent.detail,
        tokenId: consent.token?.tokenId,
        version: consent.token?.version,
        acceptedAt: consent.token?.acceptedAt?.toISOString(),
        capturedAt: consent.token?.capturedAt?.toISOString(),
      },
      locked: consent.status !== 'verified',
    };
  }

  private async getRecordOrThrow(id: string): Promise<MedicalRecordDocument> {
    const record = Types.ObjectId.isValid(id)
      ? await this.medicalRecordModel.findById(id).exec()
      : null;
    if (!record) throw new NotFoundException('Record not found');
    return record;
  }

  /** What patients have agreed to share, with whom and until when. Newest first. */
  async getConsents() {
    const grants = await this.grantModel
      .find()
      .sort({ grantedAt: -1 })
      .limit(LIST_LIMIT)
      .lean()
      .exec();
    const nameOf = await this.patientNames(grants.map((g) => g.userId));
    const now = Date.now();
    return grants.map((g) => ({
      id: String(g._id),
      patientId: String(g.userId),
      patientName: nameOf.get(String(g.userId)) ?? 'Patient',
      recipientName: g.organisationName,
      purpose: g.purpose,
      scope: describeScope(g),
      grantedAt: (g.grantedAt ?? g._id.getTimestamp()).toISOString(),
      expiresAt: g.expiresAt?.toISOString() ?? null,
      revokedAt: g.revokedAt?.toISOString() ?? null,
      status:
        g.status === 'active' && g.expiresAt && g.expiresAt.getTime() <= now
          ? 'expired'
          : g.status,
    }));
  }

  private async patientNames(
    ids: Types.ObjectId[],
  ): Promise<Map<string, string>> {
    const users = await this.userModel
      .find({ _id: { $in: [...new Set(ids.map(String))] } })
      .select('fullName')
      .lean()
      .exec();
    return new Map(users.map((u) => [String(u._id), u.fullName ?? 'Patient']));
  }

  /**
   * Record access audit: partner staff and AYUVA admins opening, downloading or
   * being granted a patient's records, newest first, with the viewer's public
   * address (rows written before addresses were captured show "Not recorded").
   */
  async getAccessLogs() {
    const rows = await this.accessLogModel
      .find({ action: { $in: ['viewed', 'downloaded', 'granted', 'revoked', 'expired'] } })
      .sort({ occurredAt: -1 })
      .limit(LIST_LIMIT)
      .lean()
      .exec();
    const nameOf = await this.patientNames(rows.map((r) => r.userId));
    const ACTION: Record<string, string> = {
      viewed: 'Opened under the patient’s share',
      downloaded: 'Downloaded under the patient’s share',
      granted: 'Share granted by the patient',
      revoked: 'Share revoked by the patient',
      expired: 'Share expired',
    };
    return rows.map((r) => ({
      id: String(r._id),
      recordId: r.grantId,
      recordName: r.recordTitle,
      patientName: nameOf.get(String(r.userId)) ?? 'Patient',
      accessorName: r.viewerName ?? r.organisationName,
      accessorRole: r.organisationName,
      purpose: r.purpose ?? ACTION[r.action] ?? r.action,
      ipAddress: displayIp(r.ipAddress) ?? 'Not recorded',
      accessedAt: r.occurredAt ? new Date(r.occurredAt).toISOString() : null,
      authStatus: 'authorized',
    }));
  }

  async archive(id: string) {
    const record = await this.medicalRecordModel.findById(id).exec();
    if (!record) throw new NotFoundException('Record not found');
    record.status = RecordStatusEnhanced.ARCHIVED;
    await record.save();
    return this.findOne(id);
  }

  /**
   * Reads the document again: fills in missing details, corrects the folder of
   * a patient's own upload, and redoes the explanation unless a clinician has
   * already confirmed it. Photos and scanned pages carry no text to read.
   */
  async reprocess(id: string, actorId: string, reason?: string) {
    const record = await this.getRecordOrThrow(id);
    // Reading the document needs the patient's consent.
    await this.assertUnlocked(record, actorId, 'reprocess');
    const { textRead, changed } = await this.orGone(
      this.records.reread(record),
    );
    record.status = textRead
      ? RecordStatusEnhanced.INTERPRETED
      : RecordStatusEnhanced.NEEDS_REVIEW;
    await record.save();
    let explained = false;
    if (textRead)
      try {
        const result = await this.interpreter.analyse(
          record.patientId.toString(),
          { recordId: record.id },
          true,
        );
        explained = result.aiStatus !== ReportAiStatus.UNAVAILABLE;
      } catch (err) {
        // The details above are saved either way.
        this.logger.warn(
          `Record ${record.id} read, not explained: ${(err as Error).message}`,
        );
      }
    await this.auditLogService.record({
      actorId,
      action: AuditAction.ADMIN_REPORT_REPROCESS,
      targetType: 'MedicalRecord',
      targetId: record.id,
      metadata: {
        reason: reason?.trim() || 'Document read again',
        textRead,
        changed,
        explained,
      },
    });
    return {
      record: await this.findOne(id),
      read: await this.whatWasRead(record),
      reread: { textRead, changed },
    };
  }

  /** Files a wrongly tagged document under the right type. */
  async changeType(id: string, type: MedicalRecordType, actorId: string) {
    const record = await this.getRecordOrThrow(id);
    const from = record.type;
    if (from !== type) {
      record.type = type;
      await record.save();
      await this.auditLogService.record({
        actorId,
        action: AuditAction.RECORD_UPDATE,
        targetType: 'MedicalRecord',
        targetId: record.id,
        metadata: { typeFrom: from, typeTo: type },
      });
    }
    return this.findOne(id);
  }

  /**
   * Opens a document for an admin who has said why. The view is written to the
   * access log first (the patient sees it in their app too); its id is then
   * what lets this admin fetch the file.
   */
  async view(id: string, actorId: string, reason: string, ip?: string) {
    const record = await this.getRecordOrThrow(id);
    await this.assertUnlocked(record, actorId, 'view_file');
    const admin = await this.userModel
      .findById(actorId)
      .select('fullName')
      .lean()
      .exec();
    const log = await this.accessLogModel.create({
      userId: record.patientId,
      grantId: viewRef(record.id),
      organisationName: 'AYUVA Admin',
      recordTitle: recordTitle(record),
      action: 'viewed',
      viewerUserId: new Types.ObjectId(actorId),
      viewerName: admin?.fullName ?? 'Admin',
      purpose: reason,
      ipAddress: ip,
    });
    await this.auditLogService.record({
      actorId,
      action: AuditAction.RECORD_VIEW,
      targetType: 'MedicalRecord',
      targetId: record.id,
      metadata: { reason },
    });
    return {
      viewId: log.id,
      record: await this.findOne(id),
      read: await this.whatWasRead(record),
    };
  }

  /** What AYUVA took from the document, to check against the page itself. */
  private async whatWasRead(record: MedicalRecordDocument) {
    const stored = await this.interpretationModel
      .findOne({ recordId: record._id })
      .lean()
      .exec();
    const values = isFromDocument(stored) ? stored?.highlightedValues : [];
    return {
      title: recordTitle(record),
      providerName: record.providerName ?? null,
      attendingPhysician: record.attendingPhysician ?? null,
      recordDate: record.recordDate?.toISOString() ?? null,
      tags: record.tags ?? [],
      from: record.patientUploaded ? 'patient' : 'provider',
      values: (values ?? []).map((v) => ({
        label: v.label,
        value: v.value,
        referenceRange: v.referenceRange ?? null,
        status: v.status,
      })),
    };
  }

  /** The file behind a view this admin logged in the last few minutes. */
  async file(id: string, viewId: string | undefined, actorId: string) {
    const logged =
      !!viewId &&
      Types.ObjectId.isValid(viewId) &&
      (await this.accessLogModel.exists({
        _id: viewId,
        viewerUserId: new Types.ObjectId(actorId),
        grantId: viewRef(id),
        occurredAt: { $gte: new Date(Date.now() - VIEW_OPEN_MS) },
      }));
    if (!logged)
      throw new ForbiddenException(
        'Open the document again and say why you need it',
      );
    const record = await this.getRecordOrThrow(id);
    // Consent may have been withdrawn since the view was logged.
    await this.assertUnlocked(record, actorId, 'view_file');
    return this.orGone(this.records.download(record.patientId.toString(), id));
  }

  /** Says so plainly when the server no longer has the stored file. */
  private async orGone<T>(read: Promise<T>): Promise<T> {
    try {
      return await read;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      throw new NotFoundException(
        'The server no longer has this file. It needs to be uploaded or sent again.',
      );
    }
  }
}
