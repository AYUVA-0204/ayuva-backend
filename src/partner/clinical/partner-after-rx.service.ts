import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as QRCode from 'qrcode';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';
import { AppNotificationsService } from '../../notifications/app-notifications.service';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { tubesFor } from '../hospital/lis-tests';
import { PartnerLisService } from '../hospital/partner-lis.service';
import { PartnerVisitsService } from '../visits/partner-visits.service';
import { PartnerDeskService } from './partner-desk.service';
import { PartnerCertificatesService } from './partner-certificates.service';
import { plainSummary } from './plain-summary';
import { AfterRxDto, CertificateDto } from './dto/after-rx.dto';
import {
  Prescription,
  PrescriptionDocument,
  PrescriptionStatus,
} from './schemas/prescription.schema';

/** What a doctor can send with a signed prescription: tests to book, the next visit, a certificate. */
@Injectable()
export class PartnerAfterRxService {
  constructor(
    @InjectModel(Prescription.name)
    private readonly rxModel: Model<PrescriptionDocument>,
    private readonly visits: PartnerVisitsService,
    private readonly desk: PartnerDeskService,
    private readonly documents: PartnerDocumentsService,
    private readonly notifications: AppNotificationsService,
    private readonly lis: PartnerLisService,
    private readonly certificates: PartnerCertificatesService,
  ) {}

  async send(actor: PartnerActor, id: string, dto: AfterRxDto) {
    const rx = await this.load(actor, id);
    const done: string[] = [];
    const problems: string[] = [];
    const attempt = async (what: () => Promise<string>) => {
      try {
        done.push(await what());
      } catch (err) {
        problems.push(err instanceof Error ? err.message : 'Not sent');
      }
    };
    if (dto.tests && rx.investigations.length)
      await attempt(async () => {
        // The hospital's own lab already has the ones it can run.
        const waiting = await this.lis.waitingTests(actor, rx.patientId);
        const toBook = rx.investigations.filter((t) => {
          const tests = tubesFor([t]).flatMap((x) => x.tests);
          return !tests.length || tests.some((x) => !waiting.has(x));
        });
        if (!toBook.length) return 'The hospital lab already has these tests';
        await this.notifications.create(rx.patientId.toString(), {
          trigger: 'tests_advised',
          category: 'appointments',
          title: 'Tests to book',
          message: `${rx.doctorName} advised: ${toBook.join(', ')}.`,
          lockScreenText: 'Your doctor sent you something',
          actionLabel: 'Book tests',
          actionRoute: '/tests',
        });
        return 'Tests sent to the patient to book';
      });
    if (dto.followUp && rx.followUpDate)
      await attempt(async () => {
        const a = await this.visits.reserveReview(
          actor,
          rx.patientId.toString(),
          rx.followUpDate!.toISOString().slice(0, 10),
        );
        return `Follow-up booked for ${a.date} at ${a.time}`;
      });
    if (dto.summary)
      await attempt(async () => {
        const points = plainSummary({
          diagnoses: (rx.diagnoses ?? []).map((d) => d.display),
          items: rx.items,
          investigations: rx.investigations,
          followUpDate: rx.followUpDate,
        });
        // In the app only: the push and lock screen carry the neutral line.
        await this.notifications.create(rx.patientId.toString(), {
          trigger: 'visit_summary',
          category: 'documents',
          title: 'Your visit in 3 points',
          message: points.map((p) => `• ${p}`).join('\n'),
          lockScreenText: 'Your doctor sent you something',
          ...(rx.vaultRecordId
            ? {
                actionLabel: 'Open prescription',
                actionRoute: '/record/[id]',
                actionParams: { id: rx.vaultRecordId.toString() },
              }
            : { actionLabel: 'Open records', actionRoute: '/records' }),
        });
        return "Plain-English summary sent to the patient's app";
      });
    if (dto.certificate)
      await attempt(async () => {
        const { buffer, fileName } = await this.certificate(
          actor,
          id,
          dto.certificate!,
        );
        await this.documents.deliverToVault({
          patientId: rx.patientId,
          buffer,
          fileName,
          type: MedicalRecordType.CERTIFICATE,
          providerName: actor.provider.name,
          attendingPhysician: rx.doctorName,
          notification: {
            trigger: 'certificate_available',
            title: 'Medical certificate',
            message: `${rx.doctorName} sent you a medical certificate.`,
            lockScreenText: 'A new document is in your vault',
          },
        });
        return 'Certificate sent to the patient';
      });
    return { done, problems };
  }

  async certificate(actor: PartnerActor, id: string, dto: CertificateDto) {
    const rx = await this.load(actor, id);
    const desk = await this.desk.details(actor.provider._id, rx.patientId);
    const from = new Date(`${dto.from}T00:00:00.000Z`);
    if (Number.isNaN(from.getTime()))
      throw new BadRequestException('Choose the first day');
    // Fitness to resume duty is a single date; the others run for days.
    const days = dto.kind === 'fitness' ? 1 : (dto.days ?? 1);
    const to = new Date(from.getTime() + (days - 1) * 864e5);
    const resumeOn =
      dto.kind === 'sick' && dto.resumeOn
        ? new Date(`${dto.resumeOn}T00:00:00.000Z`)
        : null;
    if (resumeOn && (Number.isNaN(resumeOn.getTime()) || resumeOn <= to))
      throw new BadRequestException(
        'The fit-to-resume date must be after the last day of rest',
      );
    const choice = {
      kind: dto.kind,
      from,
      to,
      days,
      resumeOn,
      privacy: dto.privacy ?? 'diagnosis',
      purpose: dto.kind === 'travel' ? (dto.purpose ?? '') : '',
    };
    const cert = await this.certificates.issue(rx, actor.provider, choice);
    const verifyUrl = this.certificates.verifyUrl(cert.certId);
    const buffer = this.documents.certificatePdf(
      rx,
      {
        ...choice,
        age: desk.age,
        certId: cert.certId,
        verifyUrl,
        qr: QRCode.create(verifyUrl, { errorCorrectionLevel: 'M' }).modules,
      },
      actor.provider,
      await this.documents.brand(actor.provider, rx.signatureRef),
    );
    const label =
      dto.kind === 'fitness'
        ? 'Fitness certificate'
        : dto.kind === 'travel'
          ? 'Travel-sports fitness certificate'
          : 'Medical certificate';
    return {
      buffer,
      certId: cert.certId,
      fileName: `${label} ${cert.certId} ${rx.patientName}.pdf`,
    };
  }

  /** Only the doctor who signed it may send more in their name. */
  private async load(actor: PartnerActor, id: string) {
    const rx = Types.ObjectId.isValid(id)
      ? await this.rxModel
          .findOne({
            _id: id,
            providerId: actor.provider._id,
            authorUserId: new Types.ObjectId(actor.userId),
            status: PrescriptionStatus.SIGNED,
          })
          .exec()
      : null;
    if (!rx) throw new NotFoundException('Signed prescription not found');
    return rx;
  }
}
