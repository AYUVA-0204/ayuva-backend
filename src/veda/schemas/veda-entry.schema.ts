import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import {
  VEDA_STATUSES,
  VEDA_TOPICS,
  type VedaCopy,
  type VedaStatus,
  type VedaTopic,
} from '../veda-rules';

@Schema({ _id: false })
class VedaSectionText {
  // Not required: a draft may be saved half-written.
  @Prop({ default: '' }) heading: string;
  @Prop({ default: '' }) body: string;
}
const VedaSectionTextSchema = SchemaFactory.createForClass(VedaSectionText);

@Schema({ _id: false })
class VedaText implements VedaCopy {
  @Prop({ required: true }) title: string;
  @Prop({ default: '' }) subtitle: string;
  @Prop({ type: [String], default: [] }) also: string[];
  @Prop({ type: [VedaSectionTextSchema], default: [] })
  sections: VedaSectionText[];
  @Prop({ default: '' }) caution: string;
  @Prop({ default: '' }) test: string;
}
const VedaTextSchema = SchemaFactory.createForClass(VedaText);

/** Who on the medical team checked the live text. */
@Schema({ _id: false })
class VedaVerification {
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) registration: string;
  @Prop({ required: true }) at: Date;
}
const VedaVerificationSchema = SchemaFactory.createForClass(VedaVerification);

export type VedaEntryDocument = HydratedDocument<VedaEntry>;

/** One entry of the app's Knowledge Hub (AYUVA Veda in Website Studio). */
@Schema({ collection: 'veda_entries', timestamps: true, versionKey: false })
export class VedaEntry {
  @Prop({ type: String, enum: VEDA_TOPICS, required: true })
  topic: VedaTopic;

  /** From the first title, then never changed: the app links to it. */
  @Prop({ required: true, unique: true })
  slug: string;

  /** What the editors are working on. */
  @Prop({ type: VedaTextSchema, required: true })
  draft: VedaText;

  /** What patients read. Absent until the entry has been verified. */
  @Prop({ type: VedaTextSchema })
  live?: VedaText;

  @Prop({ type: VedaVerificationSchema })
  verified?: VedaVerification;

  @Prop({ type: String, enum: VEDA_STATUSES, required: true })
  status: VedaStatus;

  /** Goes up with every save, so two editors can't overwrite each other. */
  @Prop({ default: 1 })
  rev: number;

  @Prop({ type: SchemaTypes.ObjectId })
  updatedBy?: Types.ObjectId;

  createdAt?: Date;
  updatedAt?: Date;
}

export const VedaEntrySchema = SchemaFactory.createForClass(VedaEntry);
VedaEntrySchema.index({ topic: 1, status: 1 });
