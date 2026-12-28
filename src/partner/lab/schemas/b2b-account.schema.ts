import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export const B2B_KINDS = [
  'clinic',
  'hospital',
  'doctor',
  'corporate',
  'other',
] as const;
export type B2BKind = (typeof B2B_KINDS)[number];

/**
 * A business that sends this lab work on agreed terms (a clinic, hospital,
 * doctor or employer): its orders are tagged, priced at its discount and
 * listed on a monthly statement.
 */
@Schema({ timestamps: true, collection: 'partner_lab_b2b_accounts' })
export class LabB2BAccount {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 }) name: string;
  @Prop({ type: String, enum: B2B_KINDS, default: 'clinic' }) kind: B2BKind;
  @Prop({ trim: true, maxlength: 120, default: '' }) contactName: string;
  @Prop({ trim: true, maxlength: 20, default: '' }) phone: string;
  @Prop({ trim: true, maxlength: 160, default: '' }) email: string;
  @Prop({ trim: true, maxlength: 20, default: '' }) gstin: string;
  @Prop({ required: true, min: 0, max: 100, default: 0 }) discountPct: number;

  /** An Ayuva organisation: its referrals to this lab are tagged automatically. */
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider' })
  linkedProviderId?: Types.ObjectId;

  @Prop({ default: true }) active: boolean;
  @Prop({ trim: true, maxlength: 500, default: '' }) notes: string;
}

export type LabB2BAccountDocument = HydratedDocument<LabB2BAccount>;
export const LabB2BAccountSchema = SchemaFactory.createForClass(LabB2BAccount);
LabB2BAccountSchema.index({ providerId: 1, name: 1 }, { unique: true });
