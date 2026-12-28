import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

/** Claim lifecycle — a TPA/insurer can raise a query before deciding. */
export enum ClaimStatus {
  DRAFT = 'draft',
  SUBMITTED = 'submitted',
  QUERY = 'query',
  APPROVED = 'approved',
  PARTIALLY_APPROVED = 'partially_approved',
  REJECTED = 'rejected',
  SETTLED = 'settled',
}

/** Once the insurer has approved (or paid), the patient is financially cleared to leave. */
export const DISCHARGE_CLEARED: ClaimStatus[] = [
  ClaimStatus.APPROVED,
  ClaimStatus.PARTIALLY_APPROVED,
  ClaimStatus.SETTLED,
];

@Schema({ _id: false })
export class ClaimEvent {
  @Prop({ required: true }) at: Date;
  @Prop({ required: true }) status: string;
  @Prop() byName?: string;
  @Prop() note?: string;
}
export const ClaimEventSchema = SchemaFactory.createForClass(ClaimEvent);

/** Something staff added for the insurer, e.g. to answer a query. */
@Schema()
export class ClaimFile {
  _id: Types.ObjectId;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) ref: string;
  @Prop({ required: true }) mime: string;
  @Prop({ required: true }) at: Date;
  @Prop() byName?: string;
}
export const ClaimFileSchema = SchemaFactory.createForClass(ClaimFile);

/** Cashless claims are asked for in steps: before treatment, for more, then for the final bill. */
export const CLAIM_STAGES = ['preauth', 'enhancement', 'final'] as const;
export type ClaimStage = (typeof CLAIM_STAGES)[number];

export type InsuranceClaimDocument = HydratedDocument<InsuranceClaim>;

/** Insurance / TPA claim tracked by the hospital's billing desk (Billing & Claims). */
@Schema({ timestamps: true, collection: 'partner_insurance_claims' })
export class InsuranceClaim {
  @Prop({ required: true, unique: true })
  claimNo: string;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'User' })
  patientId?: Types.ObjectId;

  @Prop({ required: true, trim: true })
  patientName: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerAdmission' })
  admissionId?: Types.ObjectId;

  // The insurer.
  @Prop({ required: true, trim: true })
  payer: string;

  // Third-party administrator processing the claim for the insurer, if any.
  @Prop({ trim: true }) tpaName?: string;
  // Pre-authorisation reference for a cashless claim.
  @Prop({ trim: true }) preAuthId?: string;

  @Prop({ trim: true }) policyNumber?: string;
  @Prop({ trim: true }) payerClaimRef?: string;

  // 'cashless' | 'reimbursement'
  @Prop({ default: 'cashless' })
  claimType: string;

  @Prop({ type: String, enum: CLAIM_STAGES, default: 'preauth' })
  stage: ClaimStage;

  @Prop({ type: [ClaimFileSchema], default: [] })
  files: ClaimFile[];

  @Prop({ trim: true })
  department?: string;

  @Prop({ required: true, min: 0 })
  amountClaimed: number;

  @Prop({ min: 0 }) amountApproved?: number;
  @Prop({ min: 0 }) amountSettled?: number;

  @Prop({
    type: String,
    enum: ClaimStatus,
    default: ClaimStatus.DRAFT,
    index: true,
  })
  status: ClaimStatus;

  @Prop() submittedAt?: Date;
  @Prop() decidedAt?: Date;
  @Prop() settledAt?: Date;

  @Prop({ default: '' })
  notes: string;

  @Prop({ type: [ClaimEventSchema], default: [] })
  history: ClaimEvent[];

  createdAt?: Date;
  updatedAt?: Date;
}

export const InsuranceClaimSchema =
  SchemaFactory.createForClass(InsuranceClaim);
InsuranceClaimSchema.index({ providerId: 1, status: 1, createdAt: -1 });
