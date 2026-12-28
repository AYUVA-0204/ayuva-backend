import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type AdDayDocument = HydratedDocument<AdDay>;

/** What one banner did on one day (India time). No people in it. */
@Schema({ collection: 'ad_days', versionKey: false })
export class AdDay {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  campaignId: Types.ObjectId;
  /** YYYY-MM-DD */
  @Prop({ required: true }) day: string;
  @Prop({ default: 0 }) impressions: number;
  @Prop({ default: 0 }) clicks: number;
}

export const AdDaySchema = SchemaFactory.createForClass(AdDay);
AdDaySchema.index({ campaignId: 1, day: 1 }, { unique: true });
