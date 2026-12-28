import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type PatientInsuranceDocument = HydratedDocument<PatientInsurance>;

@Schema({ timestamps: true, collection: 'patient_insurances' })
export class PatientInsurance {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
  })
  userId: Types.ObjectId;

  @Prop({ required: true, trim: true }) insurer: string;
  @Prop({ trim: true }) tpa?: string;
  @Prop({ required: true, trim: true }) policyNumber: string;
  @Prop({ trim: true }) memberId?: string;

  // Photo of the e-card, encrypted like every stored file.
  @Prop() cardRef?: string;
  @Prop() cardMime?: string;
}
export const PatientInsuranceSchema =
  SchemaFactory.createForClass(PatientInsurance);
