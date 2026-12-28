import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type VisitVitalsDocument = HydratedDocument<VisitVitals>;

/** What the nurse measured and asked before the doctor saw the patient. One per visit. */
@Schema({ timestamps: true, collection: 'partner_visit_vitals' })
export class VisitVitals {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider', required: true })
  providerId: Types.ObjectId;

  // Printed in the patient's app next to the readings.
  @Prop({ required: true }) providerName: string;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  patientId: Types.ObjectId;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Appointment',
    required: true,
    unique: true,
  })
  appointmentId: Types.ObjectId;

  @Prop({ required: true }) at: Date;
  @Prop({ required: true }) byName: string;

  @Prop() heightCm?: number;
  @Prop() weightKg?: number;
  @Prop() systolic?: number;
  @Prop() diastolic?: number;
  @Prop() pulse?: number;
  @Prop() spo2?: number;
  @Prop() tempC?: number;
  // Random blood sugar, mg/dL.
  @Prop() sugar?: number;
  @Prop({ default: '' }) complaint: string;
}
export const VisitVitalsSchema = SchemaFactory.createForClass(VisitVitals);
