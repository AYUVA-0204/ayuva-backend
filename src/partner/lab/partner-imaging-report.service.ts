import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { parseJpeg } from '../../common/pdf/simple-pdf';
import { StorageService } from '../../storage/storage.service';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { ImagingReportDto } from './dto/imaging-report.dto';
import { PartnerLabCriticalService } from './partner-lab-critical.service';
import { PartnerLabOrdersService } from './partner-lab-orders.service';
import { PartnerLabResultsService } from './partner-lab-results.service';
import type { LabOrderDocument } from './schemas/lab-order.schema';
import { ImagingReport, LabResultDocument } from './schemas/lab-result.schema';

const MAX_IMAGES = 12;

const BLANK: ImagingReport = {
  indication: '',
  findings: '',
  impression: '',
  critical: false,
  keyImages: [],
};

/**
 * A radiologist's report written beside the scan: what was seen, the images
 * that show it, and whether it can't wait. Signing goes through the same
 * release as every other report.
 */
@Injectable()
export class PartnerImagingReportService {
  constructor(
    private readonly orders: PartnerLabOrdersService,
    private readonly results: PartnerLabResultsService,
    private readonly critical: PartnerLabCriticalService,
    private readonly storage: StorageService,
  ) {}

  async get(actor: PartnerActor, orderId: string) {
    const order = await this.orders.load(actor, orderId);
    return this.view(order, await this.results.find(order));
  }

  async save(actor: PartnerActor, orderId: string, dto: ImagingReportDto) {
    const { order, result } = await this.draft(actor, orderId);
    const report = this.of(result);
    const { keyImages, ...text } = dto;
    const alarm = !!dto.critical && !report.critical;
    result.set('imagingReport', {
      ...report,
      ...text,
      keyImages: report.keyImages.map((k) => {
        const next = keyImages?.find((x) => x.id === k.id);
        return next ? { ...k, ...next } : k;
      }),
    });
    result.draftedByName = actor.member.fullName;
    if (dto.critical !== undefined) {
      const values = this.results.hasCritical(result);
      result.critical = dto.critical || values;
      if (result.critical) result.criticalSince ??= new Date();
      else {
        result.criticalSince = undefined;
        result.criticalEscalatedAt = undefined;
        result.criticalPhysicianAlertedAt = undefined;
      }
    }
    if (alarm) {
      const told = await this.critical.alertPhysician(
        actor,
        order,
        this.of(result).impression ||
          this.of(result).findings ||
          'See the scan',
        'CRITICAL scan finding: act now',
      );
      if (told) result.criticalPhysicianAlertedAt = new Date();
    }
    await result.save();
    return this.view(order, result);
  }

  async addImage(
    actor: PartnerActor,
    orderId: string,
    file: Express.Multer.File | undefined,
    caption = '',
  ) {
    if (!file || !parseJpeg(file.buffer))
      throw new BadRequestException('Attach a JPEG picture');
    const { order, result } = await this.draft(actor, orderId);
    const report = this.of(result);
    if (report.keyImages.length >= MAX_IMAGES)
      throw new BadRequestException(`A report holds ${MAX_IMAGES} key images`);
    const fileRef = await this.storage.upload(
      file.buffer,
      `${order.orderNo} key image.jpg`,
      order.patientId.toString(),
    );
    result.set('imagingReport', {
      ...report,
      keyImages: [
        ...report.keyImages,
        {
          id: randomBytes(6).toString('hex'),
          fileRef,
          caption: caption.slice(0, 200),
          forPatient: false,
          patientNote: '',
        },
      ],
    });
    await result.save();
    return this.view(order, result);
  }

  async removeImage(actor: PartnerActor, orderId: string, imageId: string) {
    const { order, result } = await this.draft(actor, orderId);
    const report = this.of(result);
    const gone = report.keyImages.find((k) => k.id === imageId);
    if (!gone) throw new NotFoundException('Key image not found');
    result.set('imagingReport', {
      ...report,
      keyImages: report.keyImages.filter((k) => k !== gone),
    });
    await result.save();
    await this.storage.remove(gone.fileRef).catch(() => undefined);
    return this.view(order, result);
  }

  async image(actor: PartnerActor, orderId: string, imageId: string) {
    const order = await this.orders.load(actor, orderId);
    const result = await this.results.find(order);
    const image = result
      ? this.of(result).keyImages.find((k) => k.id === imageId)
      : undefined;
    if (!image) throw new NotFoundException('Key image not found');
    return this.storage.read(image.fileRef);
  }

  private async draft(actor: PartnerActor, orderId: string) {
    const order = await this.orders.load(actor, orderId);
    return { order, result: await this.results.draftFor(actor, order) };
  }

  private of(result: LabResultDocument): ImagingReport {
    return { ...BLANK, ...result.toObject().imagingReport };
  }

  private view(order: LabOrderDocument, result: LabResultDocument | null) {
    const r = result ? this.of(result) : BLANK;
    return {
      ...r,
      keyImages: r.keyImages.map((k) => ({
        id: k.id,
        caption: k.caption,
        forPatient: k.forPatient,
        patientNote: k.patientNote,
      })),
      doctor: order.referringDoctorName ?? null,
      doctorAlertedAt:
        result?.criticalPhysicianAlertedAt?.toISOString() ?? null,
      signedBy:
        result?.status === 'released' ? (result.releasedByName ?? null) : null,
      signedAt: result?.releasedAt?.toISOString() ?? null,
    };
  }
}
