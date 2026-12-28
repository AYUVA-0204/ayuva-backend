import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import {
  AD_PLACEMENTS,
  AD_REGIONS,
  AD_STATES,
  AD_TARGETS,
  type AdPlacement,
  type AdRegion,
  type AdState,
  type AdTarget,
  type AdTargetKind,
} from '../ads-rules';

@Schema({ _id: false })
class AdCampaignTarget implements AdTarget {
  @Prop({ type: String, enum: AD_TARGETS, required: true }) kind: AdTargetKind;
  @Prop({ type: SchemaTypes.ObjectId }) refId?: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId }) labId?: Types.ObjectId;
  @Prop() url?: string;
}
const AdCampaignTargetSchema = SchemaFactory.createForClass(AdCampaignTarget);

export type AdCampaignDocument = HydratedDocument<AdCampaign>;

/** A banner in the patient app, run from Growth Studio Ads. */
@Schema({ collection: 'ad_campaigns', timestamps: true, versionKey: false })
export class AdCampaign {
  @Prop({ required: true }) title: string;
  @Prop({ default: '' }) subtitle: string;
  /** The button's text. */
  @Prop({ default: '' }) cta: string;
  @Prop({ type: SchemaTypes.ObjectId }) imageId?: Types.ObjectId;
  /** Shown as "Sponsored" with this name. Empty for AYUVA's own banners. */
  @Prop({ default: '' }) sponsor: string;

  @Prop({ type: String, enum: AD_PLACEMENTS, required: true })
  placement: AdPlacement;

  @Prop({ type: [String], enum: AD_REGIONS, default: [] })
  regions: AdRegion[];

  @Prop({ type: AdCampaignTargetSchema })
  target?: AdCampaignTarget;

  /** What the admin chose; `adStatus` adds the schedule to it. */
  @Prop({ type: String, enum: AD_STATES, default: 'draft', index: true })
  state: AdState;

  @Prop() startsAt?: Date;
  @Prop() endsAt?: Date;
  @Prop() launchedAt?: Date;

  /** Goes up with every change, so two admins can't overwrite each other. */
  @Prop({ default: 1 }) rev: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const AdCampaignSchema = SchemaFactory.createForClass(AdCampaign);
