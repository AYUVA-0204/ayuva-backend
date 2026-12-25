import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AdImageDocument = HydratedDocument<AdImage>;

/**
 * A banner's picture. Kept in the database, not on the server's disk: a banner
 * must survive a redeploy, and these are few and small.
 */
@Schema({ collection: 'ad_images', timestamps: true, versionKey: false })
export class AdImage {
  @Prop({ required: true }) mime: string;
  @Prop({ type: Buffer, required: true }) data: Buffer;
  /** Set while no banner uses it: just uploaded, or replaced (phones may still show the old one). */
  @Prop({ index: { expireAfterSeconds: 0 } }) expiresAt?: Date;
}

export const AdImageSchema = SchemaFactory.createForClass(AdImage);
