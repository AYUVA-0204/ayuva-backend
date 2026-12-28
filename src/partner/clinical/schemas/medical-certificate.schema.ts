import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type CertificateKind = 'sick' | 'fitness' | 'travel';
export type CertificatePrivacy = 'diagnosis' | 'confidential';

/**
 * A medical certificate issued with a signed prescription. Its ID is printed
 * with a QR code so an employer or school can check it on the public verify
 * page, which shows who issued it and the dates but never the condition.
 */
@Schema({ timestamps: true, collection: 'partner_medical_certificates' })
export class MedicalCertificate {
  @Prop({ required: true, unique: true }) certId: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider', required: true })
  providerId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Prescription', required: true })
  rxId: Types.ObjectId;

  /** The same choices on the same prescription print the same certificate (and ID). */
  @Prop({ required: true }) fingerprint: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'User', required: true })
  patientId: Types.ObjectId;

  @Prop({ required: true }) patientName: string;
  @Prop({ required: true }) doctorName: string;
  @Prop({ default: '' }) doctorRegistrationNumber: string;
  @Prop({ required: true }) facilityName: string;

  @Prop({ type: String, enum: ['sick', 'fitness', 'travel'], required: true })
  kind: CertificateKind;

  @Prop({ type: String, enum: ['diagnosis', 'confidential'], required: true })
  privacy: CertificatePrivacy;

  @Prop({ default: '' }) purpose: string;
  @Prop({ required: true }) from: Date;
  @Prop({ required: true }) to: Date;
  @Prop({ required: true }) days: number;
  @Prop() resumeOn?: Date;
  @Prop({ required: true }) issuedAt: Date;
}

export type MedicalCertificateDocument = HydratedDocument<MedicalCertificate>;
export const MedicalCertificateSchema =
  SchemaFactory.createForClass(MedicalCertificate);
MedicalCertificateSchema.index({ rxId: 1, fingerprint: 1 }, { unique: true });
