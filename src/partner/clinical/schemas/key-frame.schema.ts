import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

/** A picture saved from the imaging viewer: one scan image with the marks drawn on it. */
@Schema()
export class KeyFrame {
  _id?: Types.ObjectId;
  /** The PNG, encrypted in storage like the patient's other files. */
  @Prop({ required: true }) fileRef: string;
  @Prop({ default: '' }) caption: string;
  @Prop({ required: true }) byUserId: string;
  @Prop({ required: true }) byName: string;
  @Prop({ required: true }) at: Date;
}
export const KeyFrameSchema = SchemaFactory.createForClass(KeyFrame);
