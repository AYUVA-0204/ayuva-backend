import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { mergePdf } from '../../common/pdf/merge-pdf';
import {
  AccessLog,
  AccessLogDocument,
} from '../../core/sharing/schemas/access-log.schema';
import { InsuranceService } from '../../core/insurance/insurance.service';
import { AppNotificationsService } from '../../notifications/app-notifications.service';
import { StorageService } from '../../storage/storage.service';
import {
  ConsultationNote,
  ConsultationNoteDocument,
} from '../clinical/schemas/consultation-note.schema';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { PartnerChargesService } from './partner-charges.service';
import { PartnerClaimsService } from './partner-claims.service';
import {
  AdmissionDocument,
  PartnerAdmission,
} from './schemas/admission.schema';
import {
  ClaimStatus,
  InsuranceClaimDocument,
} from './schemas/insurance-claim.schema';
import {
  LisSample,
  LisSampleDocument,
  LisStatus,
} from './schemas/lis-sample.schema';
import {
  CaseEntryDocument,
  PartnerCaseEntry,
} from './schemas/case-file.schema';

const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

/**
 * What an insurer needs to decide a claim: the stay's documents, anything staff
 * add to answer a query, and a check that nothing is missing. All of it
 * downloads as one PDF.
 */
@Injectable()
export class PartnerClaimFilesService {
  constructor(
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(ConsultationNote.name)
    private readonly noteModel: Model<ConsultationNoteDocument>,
    @InjectModel(PartnerCaseEntry.name)
    private readonly entryModel: Model<CaseEntryDocument>,
    @InjectModel(LisSample.name)
    private readonly lisModel: Model<LisSampleDocument>,
    @InjectModel(AccessLog.name)
    private readonly accessLogModel: Model<AccessLogDocument>,
    private readonly claims: PartnerClaimsService,
    private readonly charges: PartnerChargesService,
    private readonly insurance: InsuranceService,
    private readonly documents: PartnerDocumentsService,
    private readonly storage: StorageService,
    private readonly notifications: AppNotificationsService,
    private readonly audit: AuditLogService,
  ) {}

  async detail(actor: PartnerActor, id: string) {
    const claim = await this.claims.load(actor, id);
    const s = await this.sources(actor, claim);
    const bill = claim.admissionId
      ? await this.charges.bill(actor, claim.admissionId.toString())
      : null;
    const checks = [
      {
        label: 'Diagnosis coded (ICD)',
        ok: s.notes.some((n) => n.diagnoses.length > 0),
      },
      { label: 'Signed doctor’s notes', ok: s.notes.length > 0 },
      { label: 'Itemised bill', ok: !!bill && bill.total > 0 },
      {
        label: s.waitingLabs
          ? `Lab reports (${s.waitingLabs} not verified yet)`
          : 'Lab reports',
        ok: !s.waitingLabs,
      },
      { label: 'Policy number', ok: !!claim.policyNumber },
      // Only the final bill is sent after discharge.
      ...(claim.stage === 'final' || claim.claimType === 'reimbursement'
        ? [
            {
              label: 'Discharge summary',
              ok: !!s.admission?.dischargedAt,
            },
          ]
        : []),
    ];
    return {
      ...this.claims.toResponse(claim),
      checks,
      documents: this.available(s),
      files: claim.files.map((f) => ({
        id: f._id.toString(),
        name: f.name,
        at: f.at.toISOString(),
        byName: f.byName ?? null,
      })),
      bill: bill && {
        total: bill.total,
        paid: bill.paid,
        insurerDue: bill.insurerDue,
        patientDue: bill.patientDue,
      },
    };
  }

  async addFile(
    actor: PartnerActor,
    id: string,
    file: Express.Multer.File | undefined,
  ) {
    if (!file || !FILE_TYPES.includes(file.mimetype))
      throw new BadRequestException('Attach a PDF, JPG or PNG');
    const claim = await this.open(actor, id);
    const ref = await this.storage.upload(
      file.buffer,
      file.originalname,
      `claims/${actor.provider.id}`,
    );
    claim.files.push({
      _id: new Types.ObjectId(),
      name: file.originalname.slice(0, 120),
      ref,
      mime: file.mimetype,
      at: new Date(),
      byName: actor.member.fullName,
    });
    await claim.save();
    return this.detail(actor, id);
  }

  async removeFile(actor: PartnerActor, id: string, fileId: string) {
    const claim = await this.open(actor, id);
    const file = claim.files.find((f) => f._id.toString() === fileId);
    if (!file) throw new NotFoundException('File not found');
    claim.files = claim.files.filter((f) => f !== file);
    await claim.save();
    await this.storage.remove(file.ref).catch(() => undefined);
    return this.detail(actor, id);
  }

  /** Answers the insurer's query: the note is kept on the claim, which goes back to them. */
  async reply(actor: PartnerActor, id: string, note: string) {
    const claim = await this.claims.load(actor, id);
    if (claim.status !== ClaimStatus.QUERY)
      throw new BadRequestException('There is no open query on this claim');
    await this.claims.setStatus(actor, id, {
      status: ClaimStatus.SUBMITTED,
      note,
    });
    return this.detail(actor, id);
  }

  /** The insurance card, notes, reports, bill and attachments as one PDF. */
  async packet(actor: PartnerActor, id: string, only?: string[]) {
    const claim = await this.claims.load(actor, id);
    const s = await this.sources(actor, claim);
    const wanted = this.available(s)
      .map((d) => d.key)
      .filter((k) => !only || only.includes(k));
    const brand = await this.documents.brand(actor.provider);
    const a = s.admission;
    const parts: { buffer: Buffer; mime: string }[] = [];
    const pdf = (buffer: Buffer) =>
      parts.push({ buffer, mime: 'application/pdf' });
    if (wanted.includes('card') && s.card) parts.push(s.card);
    if (wanted.includes('summary') && a)
      pdf(
        (await this.charges.dischargeSummaryPdf(actor, a.id as string)).buffer,
      );
    if (wanted.includes('notes'))
      pdf(
        this.documents.doctorNotesPdf(
          claim.patientName,
          s.notes,
          s.rounds,
          actor.provider,
          brand,
        ),
      );
    if (wanted.includes('labs') && a)
      pdf(this.documents.stayReportsPdf(a, s.labs, actor.provider, brand));
    if (wanted.includes('bill') && a)
      pdf((await this.charges.billPdf(actor, a.id as string)).buffer);
    for (const f of claim.files)
      if (!only || only.includes(f._id.toString()))
        parts.push({ buffer: await this.storage.read(f.ref), mime: f.mime });
    const cover = this.documents.claimCoverPdf(
      claim,
      [
        ...this.available(s)
          .filter((d) => wanted.includes(d.key))
          .map((d) => d.name),
        ...claim.files
          .filter((f) => !only || only.includes(f._id.toString()))
          .map((f) => f.name),
      ],
      actor.provider,
      brand,
    );
    const merged = await mergePdf([
      { buffer: cover, mime: 'application/pdf' },
      ...parts,
    ]);
    await this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_CLAIM_UPDATE,
      targetType: 'InsuranceClaim',
      targetId: claim.id as string,
      metadata: {
        providerId: actor.provider.id,
        label: `${claim.claimNo}: packet for the insurer`,
        documents: wanted,
      },
      ipAddress: actor.ip,
    });
    // The patient sees that their documents were put together for the insurer.
    if (claim.patientId)
      await this.accessLogModel.create({
        userId: claim.patientId,
        grantId: 'insurance-claim',
        organisationName: actor.provider.name,
        recordTitle: `documents for your insurance claim ${claim.claimNo}`,
        action: 'viewed',
        viewerUserId: actor.member.userId,
        viewerName: actor.member.fullName,
      });
    return { buffer: merged, fileName: `Claim ${claim.claimNo}.pdf` };
  }

  /** Tells the patient what the insurer didn't cover. */
  async askPatient(actor: PartnerActor, id: string) {
    const claim = await this.claims.load(actor, id);
    const bill = claim.admissionId
      ? await this.charges.bill(actor, claim.admissionId.toString())
      : null;
    if (!claim.patientId || !bill || bill.patientDue <= 0)
      throw new BadRequestException('There is nothing for the patient to pay');
    await this.notifications.create(claim.patientId.toString(), {
      trigger: 'bill_patient_share',
      category: 'general',
      title: 'Your share of the hospital bill',
      message: `Your insurer has answered. Your share at ${actor.provider.name} is Rs. ${bill.patientDue.toFixed(2)}. Please pay at the billing desk.`,
      lockScreenText: 'A message about your hospital bill',
      actionRoute: '/notifications',
    });
    return { amount: bill.patientDue };
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  private async open(actor: PartnerActor, id: string) {
    const claim = await this.claims.load(actor, id);
    if (claim.status === ClaimStatus.SETTLED)
      throw new BadRequestException('A settled claim can’t be changed');
    return claim;
  }

  private async sources(actor: PartnerActor, claim: InsuranceClaimDocument) {
    const admission = claim.admissionId
      ? await this.admissionModel.findById(claim.admissionId).exec()
      : null;
    const during = admission
      ? {
          $gte: new Date(admission.admittedAt.getTime() - 864e5),
          $lte: admission.dischargedAt ?? new Date(),
        }
      : null;
    const none = Promise.resolve([]);
    const [notes, rounds, samples, card]: [
      ConsultationNoteDocument[],
      CaseEntryDocument[],
      LisSampleDocument[],
      Awaited<ReturnType<InsuranceService['card']>>,
    ] = await Promise.all([
      claim.patientId && during
        ? this.noteModel
            .find({
              providerId: actor.provider._id,
              patientId: claim.patientId,
              signedAt: during,
            })
            .sort({ signedAt: 1 })
            .exec()
        : none,
      admission
        ? this.entryModel
            .find({
              admissionId: admission._id,
              kind: { $in: ['round', 'procedure', 'opinion'] },
              struckAt: null,
            })
            .sort({ at: 1 })
            .exec()
        : none,
      admission
        ? this.lisModel
            .find({
              providerId: actor.provider._id,
              admissionId: admission._id,
              status: { $nin: [LisStatus.CANCELLED, LisStatus.REJECTED] },
            })
            .sort({ verifiedAt: 1 })
            .exec()
        : none,
      claim.patientId ? this.insurance.card(claim.patientId) : null,
    ]);
    const labs = samples.filter((x) => x.status === LisStatus.VERIFIED);
    return {
      admission,
      notes,
      rounds,
      labs,
      waitingLabs: samples.length - labs.length,
      card,
    };
  }

  private available(s: Awaited<ReturnType<typeof this.sources>>) {
    return [
      s.card && { key: 'card', name: 'Insurance card' },
      s.admission?.dischargedAt && {
        key: 'summary',
        name: 'Discharge summary',
      },
      (s.notes.length > 0 || s.rounds.length > 0) && {
        key: 'notes',
        name: 'Doctors’ notes',
      },
      s.labs.length > 0 && {
        key: 'labs',
        name: `Lab reports (${s.labs.length})`,
      },
      s.admission && { key: 'bill', name: 'Itemised bill' },
    ].filter((d): d is { key: string; name: string } => !!d);
  }
}
