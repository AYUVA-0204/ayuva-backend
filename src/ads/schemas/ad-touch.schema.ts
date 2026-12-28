import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type AdTouchDocument = HydratedDocument<AdTouch>;

/**
 * When someone last saw and tapped a banner: so they aren't counted twice, and
 * so a booking can be put down to it. Deletes itself after a week.
 */
@Schema({ collection: 'ad_touches', versionKey: false })
export class AdTouch {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  personId: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  campaignId: Types.ObjectId;
  @Prop() seenAt?: Date;
  @Prop() tappedAt?: Date;
  @Prop({ required: true, index: { expireAfterSeconds: 0 } }) expiresAt: Date;
}

export const AdTouchSchema = SchemaFactory.createForClass(AdTouch);
AdTouchSchema.index({ personId: 1, campaignId: 1 }, { unique: true });
