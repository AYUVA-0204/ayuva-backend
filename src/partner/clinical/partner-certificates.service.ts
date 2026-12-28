import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import type { ProviderDocument } from '../../core/providers/schemas/provider.schema';
import {
  CertificateKind,
  CertificatePrivacy,
  MedicalCertificate,
  MedicalCertificateDocument,
} from './schemas/medical-certificate.schema';
import {
  Prescription,
  PrescriptionDocument,
  PrescriptionStatus,
} from './schemas/prescription.schema';

/** No 0/O, 1/I/L: the ID is read off paper. */
const ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newCertificateId(): string {
  const bytes = randomBytes(10);
  let id = '';
  for (const b of bytes) id += ID_ALPHABET[b % ID_ALPHABET.length];
  return `MC-${id.slice(0, 5)}-${id.slice(5)}`;
}

/** "Ramesh Kumar" -> "R***** K****": enough to match the paper, not to identify someone. */
export function maskName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0]}${'*'.repeat(Math.max(1, w.length - 1))}`)
    .join(' ');
}

export interface CertificateChoice {
  kind: CertificateKind;
  from: Date;
  to: Date;
  days: number;
  resumeOn: Date | null;
  privacy: CertificatePrivacy;
  purpose: string;
}

const isoDay = (d: Date | null | undefined) =>
  d ? d.toISOString().slice(0, 10) : null;

/** Issues certificate IDs and answers the public verify page. */
@Injectable()
export class PartnerCertificatesService {
  constructor(
    @InjectModel(MedicalCertificate.name)
    private readonly certModel: Model<MedicalCertificateDocument>,
    @InjectModel(Prescription.name)
    private readonly rxModel: Model<PrescriptionDocument>,
    private readonly config: ConfigService,
  ) {}

  verifyUrl(certId: string) {
    return `${this.config.get<string>('frontend.url') ?? ''}/verify/${certId}`;
  }

  /** The certificate for these choices on this prescription: the existing one when it was printed before. */
  async issue(
    rx: PrescriptionDocument,
    provider: ProviderDocument,
    c: CertificateChoice,
  ): Promise<MedicalCertificateDocument> {
    const fingerprint = createHash('sha256')
      .update(
        [
          c.kind,
          isoDay(c.from),
          c.days,
          isoDay(c.resumeOn),
          c.privacy,
          c.purpose.trim().toLowerCase(),
        ].join('|'),
      )
      .digest('hex');
    const existing = await this.certModel
      .findOne({ rxId: rx._id, fingerprint })
      .exec();
    if (existing) return existing;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.certModel.create({
          certId: newCertificateId(),
          providerId: provider._id,
          rxId: rx._id,
          fingerprint,
          patientId: rx.patientId,
          patientName: rx.patientName,
          doctorName: rx.doctorName,
          doctorRegistrationNumber: rx.doctorRegistrationNumber ?? '',
          facilityName: provider.name,
          kind: c.kind,
          privacy: c.privacy,
          purpose: c.purpose.trim(),
          from: c.from,
          to: c.to,
          days: c.days,
          resumeOn: c.resumeOn ?? undefined,
          issuedAt: new Date(),
        });
      } catch (err) {
        if ((err as { code?: number }).code !== 11000 || attempt >= 3)
          throw err;
        // Printed twice at once, or (rarely) an ID clash: use the stored one or retry.
        const raced = await this.certModel
          .findOne({ rxId: rx._id, fingerprint })
          .exec();
        if (raced) return raced;
      }
    }
  }

  /**
   * The public verify page: who issued it, for whom (masked) and the dates.
   * Never the condition, whatever the certificate's privacy setting.
   */
  async verify(certId: string) {
    const id = certId.trim().toUpperCase();
    const cert = /^MC-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(id)
      ? await this.certModel.findOne({ certId: id }).exec()
      : null;
    if (!cert) throw new NotFoundException('No certificate with this ID');
    const rx = await this.rxModel
      .findById(cert.rxId)
      .select('status cancelledAt')
      .lean()
      .exec();
    const cancelled = !rx || rx.status === PrescriptionStatus.CANCELLED;
    return {
      certId: cert.certId,
      status: cancelled ? ('cancelled' as const) : ('valid' as const),
      kind: cert.kind,
      patient: maskName(cert.patientName),
      doctorName: cert.doctorName,
      registrationNumber: cert.doctorRegistrationNumber || null,
      facilityName: cert.facilityName,
      purpose: cert.kind === 'travel' ? cert.purpose || null : null,
      from: isoDay(cert.from),
      to: isoDay(cert.to),
      days: cert.days,
      resumeOn: isoDay(cert.resumeOn),
      issuedAt: cert.issuedAt.toISOString(),
    };
  }
}
