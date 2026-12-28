import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { LiveBus } from '../../common/live/live-bus.service';
import { parseJpeg } from '../../common/pdf/simple-pdf';
import {
  Provider,
  ProviderDocument,
} from '../../core/providers/schemas/provider.schema';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';
import { User, UserDocument } from '../../core/users/schemas/user.schema';
import { AppNotificationsService } from '../../notifications/app-notifications.service';
import { StorageService } from '../../storage/storage.service';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import { PartnerNotifierService } from '../notify/partner-notifier.service';
import { PartnerTrigger } from '../notify/partner-triggers';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { CONSENT_TEMPLATES, consentText } from './consent-templates';
import {
  DecideConsentDto,
  RequestConsentDto,
  SignConsentDto,
} from './dto/case-file.dto';
import { PartnerCaseFileService } from './partner-case-file.service';
import {
  AdmissionDocument,
  AdmissionStatus,
  PartnerAdmission,
} from './schemas/admission.schema';
import { ConsentDocument, PartnerConsent } from './schemas/case-file.schema';

const SIGNATURE_MAX_BYTES = 300 * 1024;

/**
 * Informed consent during a stay: signed on the ward's tablet or approved in
 * the patient's app. The wording shown is kept, and a signed form becomes a
 * timestamped PDF on the case file (and in the patient's vault).
 */
@Injectable()
export class PartnerConsentsService {
  constructor(
    @InjectModel(PartnerConsent.name)
    private readonly consentModel: Model<ConsentDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly caseFile: PartnerCaseFileService,
    private readonly documents: PartnerDocumentsService,
    private readonly storage: StorageService,
    private readonly notifier: PartnerNotifierService,
    private readonly appNotifications: AppNotificationsService,
    private readonly live: LiveBus,
  ) {}

  templates() {
    return CONSENT_TEMPLATES;
  }

  async list(actor: PartnerActor, admissionId: string) {
    const a = await this.caseFile.load(actor, admissionId);
    const rows = await this.consentModel
      .find({ admissionId: a._id })
      .sort({ requestedAt: -1 })
      .exec();
    return rows.map((c) => this.view(c));
  }

  async request(
    actor: PartnerActor,
    admissionId: string,
    dto: RequestConsentDto,
  ) {
    const a = await this.caseFile.loadOpen(actor, admissionId);
    const t = CONSENT_TEMPLATES.find((x) => x.key === dto.template);
    if (!t) throw new BadRequestException('Unknown consent form');
    if (t.needsProcedure && !dto.procedure)
      throw new BadRequestException(
        'Name the procedure the patient is consenting to',
      );
    if (dto.method === 'app' && !(await this.hasApp(a.patientId)))
      throw new BadRequestException(
        'This patient has no Ayuva app account. Take the signature on the tablet instead.',
      );
    const c = await this.consentModel.create({
      providerId: a.providerId,
      providerName: actor.provider.name,
      admissionId: a._id,
      admissionNo: a.admissionNo,
      patientId: a.patientId,
      patientName: a.patientName,
      template: t.key,
      title: t.title,
      paragraphs: consentText(t, {
        patient: a.patientName,
        hospital: actor.provider.name,
        procedure: dto.procedure,
      }),
      procedure: dto.procedure,
      method: dto.method,
      requestedAt: new Date(),
      requestedByName: actor.member.fullName,
    });
    if (dto.method === 'app')
      await this.appNotifications.create(a.patientId!.toString(), {
        trigger: 'consent_requested',
        category: 'documents',
        title: 'Consent form to read',
        message: `${actor.provider.name} asks you to read and decide on a consent form.`,
        lockScreenText: 'A hospital has sent you a form',
        actionLabel: 'Read',
        actionRoute: '/consent/[id]',
        actionParams: { id: c.id as string },
      });
    await this.caseFile.record(actor, a, `Consent requested: ${t.title}`);
    return this.view(c);
  }

  async signOnTablet(
    actor: PartnerActor,
    id: string,
    dto: SignConsentDto,
    file: Express.Multer.File | undefined,
  ) {
    const c = await this.load(actor, id, ['pending']);
    if (!file?.buffer?.length)
      throw new BadRequestException('Add the signature');
    if (file.size > SIGNATURE_MAX_BYTES || !parseJpeg(file.buffer))
      throw new BadRequestException(
        'The signature must be a JPEG under 300 KB',
      );
    const a = await this.caseFile.loadOpen(actor, c.admissionId.toString());
    c.signerName = dto.signerName;
    c.relationship = dto.relationship;
    c.witnessName = dto.witnessName || actor.member.fullName;
    c.signatureRef = await this.storage.upload(
      file.buffer,
      'consent-signature.jpg',
      (a.patientId ?? a._id).toString(),
    );
    await this.complete(c, a);
    await this.caseFile.record(actor, a, `Consent signed: ${c.title}`);
    return this.view(c);
  }

  async withdraw(actor: PartnerActor, id: string) {
    const c = await this.load(actor, id, ['pending', 'signed']);
    const a = await this.caseFile.loadOpen(actor, c.admissionId.toString());
    c.status = 'withdrawn';
    c.decidedAt = new Date();
    await c.save();
    await this.caseFile.record(actor, a, `Consent withdrawn: ${c.title}`);
    return this.view(c);
  }

  async pdf(actor: PartnerActor, id: string) {
    const c = await this.load(actor, id, ['signed', 'withdrawn']);
    return {
      buffer: this.documents.consentPdf(
        c,
        actor.provider,
        await this.documents.brand(actor.provider, c.signatureRef),
      ),
      fileName: `${c.title} ${c.admissionNo}.pdf`,
    };
  }

  // ── The patient's app ─────────────────────────────────────────────────────

  async forPatient(userId: string) {
    const rows = await this.consentModel
      .find({ patientId: new Types.ObjectId(userId), method: 'app' })
      .sort({ requestedAt: -1 })
      .limit(50)
      .exec();
    return rows.map((c) => this.view(c));
  }

  async oneForPatient(userId: string, id: string) {
    return this.view(await this.own(userId, id));
  }

  async decide(userId: string, id: string, dto: DecideConsentDto) {
    const c = await this.own(userId, id);
    if (c.status !== 'pending')
      throw new ConflictException(
        c.status === 'withdrawn'
          ? 'The hospital has withdrawn this form'
          : 'You have already decided on this form',
      );
    const a = await this.admissionModel.findById(c.admissionId).exec();
    if (!a || a.status !== AdmissionStatus.ADMITTED)
      throw new BadRequestException('This hospital stay has ended');
    if (dto.decision === 'signed') {
      if (!dto.signerName || dto.signerName.length < 2)
        throw new BadRequestException('Type your full name to sign');
      c.signerName = dto.signerName;
      c.relationship = 'self';
      await this.complete(c, a);
    } else {
      c.status = 'declined';
      c.decidedAt = new Date();
      await c.save();
    }
    this.live.publish(a.providerId, 'wards');
    await this.notifier.emit(a.providerId, {
      trigger: PartnerTrigger.ADMISSION_UPDATE,
      title: `Consent ${dto.decision}`,
      message: `${a.patientName} ${dto.decision} "${c.title}" in the app.`,
      safeMessage: `A consent form on ${a.admissionNo} was ${dto.decision}.`,
      route: '/partner/wards',
      params: { admissionId: a.id as string },
      memberIds: a.attendingMemberId ? [a.attendingMemberId.toString()] : [],
    });
    return this.view(c);
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  private async complete(c: ConsentDocument, a: AdmissionDocument) {
    c.status = 'signed';
    c.decidedAt = new Date();
    await c.save();
    if (!a.patientId) return;
    const provider = await this.providerModel.findById(a.providerId).exec();
    if (!provider) return;
    const record = await this.documents.deliverToVault({
      patientId: a.patientId,
      buffer: this.documents.consentPdf(
        c,
        provider,
        await this.documents.brand(provider, c.signatureRef),
      ),
      fileName: `${c.title} ${a.admissionNo} - ${provider.name}.pdf`,
      type: MedicalRecordType.CERTIFICATE,
      providerName: provider.name,
      procedureType: c.title,
      recordDate: c.decidedAt,
      tags: ['consent-form'],
      notification: {
        trigger: 'consent_signed',
        title: 'Signed consent form',
        message: `A copy of the form you signed at ${provider.name} is in your Medical Vault.`,
        lockScreenText: 'A new document is in your vault',
      },
    });
    c.vaultRecordId = record._id;
    await c.save();
  }

  private async hasApp(patientId: Types.ObjectId | undefined) {
    return (
      !!patientId &&
      !!(await this.userModel.exists({
        _id: patientId,
        managedByProviderId: { $exists: false },
      }))
    );
  }

  private async own(userId: string, id: string) {
    const c = Types.ObjectId.isValid(id)
      ? await this.consentModel
          .findOne({ _id: id, patientId: new Types.ObjectId(userId) })
          .exec()
      : null;
    if (!c) throw new NotFoundException('Consent form not found');
    return c;
  }

  private async load(
    actor: PartnerActor,
    id: string,
    statuses: ConsentDocument['status'][],
  ) {
    const c = Types.ObjectId.isValid(id)
      ? await this.consentModel
          .findOne({ _id: id, providerId: actor.provider._id })
          .exec()
      : null;
    if (!c) throw new NotFoundException('Consent form not found');
    if (!statuses.includes(c.status))
      throw new ConflictException(`This form is already ${c.status}`);
    return c;
  }

  private view(c: ConsentDocument) {
    return {
      id: c.id as string,
      template: c.template,
      title: c.title,
      paragraphs: c.paragraphs,
      procedure: c.procedure ?? null,
      method: c.method,
      status: c.status,
      providerName: c.providerName,
      patientName: c.patientName,
      signerName: c.signerName ?? null,
      relationship: c.relationship ?? null,
      witnessName: c.witnessName ?? null,
      requestedAt: c.requestedAt.toISOString(),
      requestedByName: c.requestedByName,
      decidedAt: c.decidedAt?.toISOString() ?? null,
    };
  }
}
