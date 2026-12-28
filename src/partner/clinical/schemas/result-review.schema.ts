import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

/** A doctor ticked a lab result as reviewed: it leaves their "Lab results to review" strip. */
@Schema({ timestamps: true, collection: 'partner_result_reviews' })
export class ResultReview {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider', required: true })
  providerId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerMember', required: true })
  memberId: Types.ObjectId;

  /** "lis:<sampleId>" or "lab:<orderId>". */
  @Prop({ required: true }) key: string;
}

export type ResultReviewDocument = HydratedDocument<ResultReview>;
export const ResultReviewSchema = SchemaFactory.createForClass(ResultReview);
ResultReviewSchema.index({ memberId: 1, key: 1 }, { unique: true });
