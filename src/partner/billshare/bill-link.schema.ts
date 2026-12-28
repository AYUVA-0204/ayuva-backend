import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

/** The papers a desk can share: each one has its own PDF. */
export const BILL_KINDS = [
  'payment',
  'online',
  'pharmacy',
  'lab',
  'admission',
] as const;
export type BillKind = (typeof BILL_KINDS)[number];

export type BillLinkDocument = HydratedDocument<BillLink>;

/**
 * A web link to one bill or receipt, for the patient and whoever pays for
 * them. It opens as often as needed until it runs out. The token is stored
 * only as a hash, so the database can't be used to open anyone's bill.
 */
@Schema({ timestamps: true, collection: 'partner_bill_links' })
export class BillLink {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  @Prop({ type: String, enum: BILL_KINDS, required: true }) kind: BillKind;
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  targetId: Types.ObjectId;

  @Prop({ required: true, unique: true }) tokenHash: string;
  @Prop({ required: true }) expiresAt: Date;
  @Prop() createdByName?: string;

  @Prop({ default: 0 }) views: number;
  @Prop() lastViewedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}
export const BillLinkSchema = SchemaFactory.createForClass(BillLink);
// Kept a month after it stops working, so the page can say "expired" and not "wrong link".
BillLinkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 86_400 });
