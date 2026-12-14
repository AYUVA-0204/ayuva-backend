import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type ResultFlag =
  | 'normal'
  | 'low'
  | 'high'
  | 'critical_low'
  | 'critical_high'
  | 'abnormal'
  | 'none';

@Schema({ _id: false })
export class ResultValue {
  @Prop({ required: true }) name: string;
  @Prop({ default: '' }) value: string;
  @Prop() unit?: string;
  @Prop() refLow?: number;
  @Prop() refHigh?: number;
  @Prop() refText?: string;
  @Prop() criticalLow?: number;
  @Prop() criticalHigh?: number;
  @Prop({ default: 'none' }) flag: string;
}
export const ResultValueSchema = SchemaFactory.createForClass(ResultValue);

@Schema({ _id: false })
export class ResultTest {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'LabCatalogItem' })
  testId?: Types.ObjectId;
  @Prop({ required: true }) name: string;
  @Prop({ type: [ResultValueSchema], default: [] }) values: ResultValue[];
}
export const ResultTestSchema = SchemaFactory.createForClass(ResultTest);

/** A slice pinned to the report as the radiologist saw it, marks included. */
@Schema({ _id: false })
export class KeyImage {
  @Prop({ required: true }) id: string;
  @Prop({ required: true }) fileRef: string;
  @Prop({ default: '' }) caption: string;
  // Also sent to the patient, with this note in plain words.
  @Prop({ default: false }) forPatient: boolean;
  @Prop({ default: '' }) patientNote: string;
}
export const KeyImageSchema = SchemaFactory.createForClass(KeyImage);

@Schema({ _id: false })
export class ImagingReport {
  @Prop({ default: '' }) indication: string;
  @Prop({ default: '' }) findings: string;
  @Prop({ default: '' }) impression: string;
  @Prop({ default: false }) critical: boolean;
  @Prop({ type: [KeyImageSchema], default: [] }) keyImages: KeyImage[];
}
export const ImagingReportSchema = SchemaFactory.createForClass(ImagingReport);

export type LabResultDocument = HydratedDocument<LabResult>;

/**
 * Structured report built in the Report Builder. Technicians draft it; a
 * pathologist (or the centre admin) releases it, which renders the PDF into
 * the patient's vault. Released values feed lab-trend charts on the Patient
 * Timeline for doctors the patient has shared that report with.
 */
@Schema({ _id: false })
export class ResultCheckEntry {
  @Prop({ required: true }) kind: string;
  @Prop({ required: true }) code: string;
  @Prop({ required: true }) severity: string;
  @Prop({ type: [String], default: [] }) parameters: string[];
  @Prop({ required: true }) message: string;
  @Prop() previousValue?: number;
  @Prop() previousUnit?: string;
  @Prop() previousAt?: Date;
}
export const ResultCheckEntrySchema =
  SchemaFactory.createForClass(ResultCheckEntry);

/** Finished tests sent to the patient before the rest of the order was ready. */
@Schema({ _id: false })
export class PartialRelease {
  @Prop({ required: true }) at: Date;
  @Prop({ required: true }) byName: string;
  @Prop({ type: [String], default: [] }) tests: string[];
  @Prop({ type: [String], default: [] }) pending: string[];
  @Prop({ type: SchemaTypes.ObjectId, ref: 'MedicalRecord' })
  recordId?: Types.ObjectId;
}
export const PartialReleaseSchema =
  SchemaFactory.createForClass(PartialRelease);

@Schema({ timestamps: true, collection: 'partner_lab_results' })
export class LabResult {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'PartnerLabOrder',
    required: true,
    unique: true,
  })
  orderId: Types.ObjectId;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  patientId: Types.ObjectId;

  @Prop({ type: [ResultTestSchema], default: [] })
  tests: ResultTest[];

  @Prop({ type: ImagingReportSchema })
  imagingReport?: ImagingReport;

  @Prop({ type: [PartialReleaseSchema], default: [] })
  partialReleases: PartialRelease[];

  // Interpretive comment written by the signing pathologist.
  @Prop({ default: '' })
  comments: string;

  @Prop({ type: String, enum: ['draft', 'released'], default: 'draft' })
  status: string;

  @Prop({ default: false })
  critical: boolean;

  // Critical values ("Test|Parameter#n") the lab has already been alerted about,
  // so each one alerts once as it's entered rather than on every save.
  @Prop({ type: [String], default: [] })
  criticalAlerted: string[];

  /** When a critical value first appeared (cleared when none remain); drives the board and escalation. */
  @Prop() criticalSince?: Date;
  /** The ordering doctor was alerted before sign-off (Ayuva referrals only). */
  @Prop() criticalPhysicianAlertedAt?: Date;
  /** No call-out was recorded in time, so lab management was alerted. */
  @Prop() criticalEscalatedAt?: Date;

  /** Delta and contamination checks from the last save (see result-checks.ts). */
  @Prop({ type: [ResultCheckEntrySchema], default: [] })
  checks: ResultCheckEntry[];
  @Prop() checksAcknowledgedBy?: string;
  @Prop() checksNote?: string;

  @Prop() draftedByName?: string;
  @Prop() releasedByName?: string;
  // The signer's qualifications, registration and signature as they were then.
  @Prop() signerDetails?: string;
  @Prop() signatureRef?: string;
  @Prop() releasedAt?: Date;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'MedicalRecord',
    index: true,
    sparse: true,
  })
  recordId?: Types.ObjectId;

  createdAt?: Date;
  updatedAt?: Date;
}

export const LabResultSchema = SchemaFactory.createForClass(LabResult);
LabResultSchema.index({ critical: 1, criticalSince: -1 });
