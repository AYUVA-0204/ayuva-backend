import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

/** What a case-file entry is: ward rounds, nurse handovers, procedures, care given, specialist opinions. */
export const CASE_ENTRY_KINDS = [
  'round',
  'handover',
  'procedure',
  'care',
  'opinion_request',
  'opinion',
] as const;
export type CaseEntryKind = (typeof CASE_ENTRY_KINDS)[number];

export type CaseEntryDocument = HydratedDocument<PartnerCaseEntry>;

/**
 * One dated entry in an inpatient's case file. Entries are never edited: a
 * mistake is struck out with a reason and stays readable.
 */
@Schema({ timestamps: true, collection: 'partner_case_entries' })
export class PartnerCaseEntry {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider', required: true })
  providerId: Types.ObjectId;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'PartnerAdmission',
    required: true,
  })
  admissionId: Types.ObjectId;

  @Prop({ type: String, enum: CASE_ENTRY_KINDS, required: true })
  kind: CaseEntryKind;

  // The procedure or care given ("Wound dressing"); rounds and handovers have none.
  @Prop({ trim: true }) title?: string;
  @Prop({ required: true, trim: true }) text: string;
  @Prop({ required: true }) at: Date;

  // An opinion request: who it's for. An opinion: the request it answers.
  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerMember' })
  toMemberId?: Types.ObjectId;
  @Prop() toName?: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerCaseEntry' })
  replyTo?: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerMember' })
  byMemberId?: Types.ObjectId;
  @Prop({ required: true }) byName: string;
  @Prop() byRole?: string;

  @Prop() struckAt?: Date;
  @Prop() struckByName?: string;
  @Prop() struckReason?: string;

  createdAt?: Date;
}
export const PartnerCaseEntrySchema =
  SchemaFactory.createForClass(PartnerCaseEntry);
PartnerCaseEntrySchema.index({ admissionId: 1, at: -1 });

export type MedicineUseDocument = HydratedDocument<PartnerMedicineUse>;

/** A medicine given, or a consumable used, on the ward: what, how much, which batch, when and by whom. */
@Schema({ timestamps: true, collection: 'partner_medicine_uses' })
export class PartnerMedicineUse {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider', required: true })
  providerId: Types.ObjectId;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'PartnerAdmission',
    required: true,
  })
  admissionId: Types.ObjectId;

  @Prop({ type: String, enum: ['medicine', 'consumable'], required: true })
  kind: 'medicine' | 'consumable';

  @Prop({ required: true, trim: true }) name: string;
  @Prop({ trim: true }) dose?: string;
  @Prop({ trim: true }) route?: string;
  @Prop({ required: true, min: 0 }) quantity: number;
  @Prop({ trim: true }) unit?: string;
  @Prop({ trim: true }) batchNo?: string;

  // Held, refused, and missed doses are recorded too, with the reason.
  @Prop({
    type: String,
    enum: ['given', 'held', 'refused', 'missed'],
    required: true,
  })
  outcome: 'given' | 'held' | 'refused' | 'missed';
  @Prop({ trim: true }) reason?: string;

  @Prop({ required: true }) at: Date;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerMember' })
  byMemberId?: Types.ObjectId;
  @Prop({ required: true }) byName: string;

  createdAt?: Date;
}
export const PartnerMedicineUseSchema =
  SchemaFactory.createForClass(PartnerMedicineUse);
PartnerMedicineUseSchema.index({ admissionId: 1, at: -1 });

export type ConsentDocument = HydratedDocument<PartnerConsent>;

/**
 * An informed consent asked for during a stay. Signed on the ward's tablet or
 * approved in the patient's app; the wording is kept as it was shown. A
 * surgical consent belongs to its theatre case, and is signed by the surgeon too.
 */
@Schema({ timestamps: true, collection: 'partner_consents' })
export class PartnerConsent {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider', required: true })
  providerId: Types.ObjectId;
  @Prop({ required: true }) providerName: string;

  // Always there on a ward form; missing on a day-care operation.
  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerAdmission', index: true })
  admissionId?: Types.ObjectId;
  @Prop() admissionNo?: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'OtCase' })
  otCaseId?: Types.ObjectId;
  @Prop() otCaseNo?: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'User', index: true, sparse: true })
  patientId?: Types.ObjectId;
  @Prop({ required: true }) patientName: string;

  @Prop({ required: true }) template: string;
  @Prop({ required: true }) title: string;
  // The exact wording shown to the signer.
  @Prop({ type: [String], required: true }) paragraphs: string[];
  @Prop({ trim: true }) procedure?: string;
  // The risks the surgeon went through, as listed on the sheet.
  @Prop({ type: [String], default: undefined }) risks?: string[];

  @Prop({ type: String, enum: ['tablet', 'app'], required: true })
  method: 'tablet' | 'app';
  @Prop({
    type: String,
    enum: ['pending', 'signed', 'declined', 'withdrawn'],
    default: 'pending',
  })
  status: 'pending' | 'signed' | 'declined' | 'withdrawn';

  @Prop() signerName?: string;
  // 'self' or how they're related to the patient.
  @Prop() relationship?: string;
  @Prop() witnessName?: string;
  @Prop() signatureRef?: string;
  @Prop() surgeonName?: string;
  @Prop() surgeonSignatureRef?: string;
  @Prop() decidedAt?: Date;

  @Prop({ required: true }) requestedAt: Date;
  @Prop({ required: true }) requestedByName: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'MedicalRecord' })
  vaultRecordId?: Types.ObjectId;

  createdAt?: Date;
}
export const PartnerConsentSchema =
  SchemaFactory.createForClass(PartnerConsent);
