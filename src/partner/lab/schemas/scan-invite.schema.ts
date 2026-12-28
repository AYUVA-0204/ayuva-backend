import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type ScanInviteDocument = HydratedDocument<ScanInvite>;

/**
 * Lets one named specialist outside the organisation look at one scan, without
 * the patient's details, for a few hours. The link and its code are stored
 * only as hashes.
 */
@Schema({ timestamps: true, collection: 'partner_scan_invites' })
export class ScanInvite {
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
    index: true,
  })
  orderId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  @Prop({ required: true, trim: true }) guestName: string;
  @Prop({ required: true, unique: true }) tokenHash: string;
  @Prop({ required: true }) codeHash: string;
  @Prop({ default: 0 }) wrongCodes: number;
  @Prop({ required: true }) expiresAt: Date;
  @Prop() endedAt?: Date;
  @Prop() openedAt?: Date;

  createdAt?: Date;
}
export const ScanInviteSchema = SchemaFactory.createForClass(ScanInvite);
