import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

@Schema({ _id: false })
export class OrderSetDiagnosis {
  @Prop({ required: true }) icd11: string;
  @Prop({ default: '' }) snomed: string;
  @Prop({ required: true }) display: string;
}
export const OrderSetDiagnosisSchema =
  SchemaFactory.createForClass(OrderSetDiagnosis);

@Schema({ _id: false })
export class OrderSetMedicine {
  @Prop({ required: true }) medicine: string;
  @Prop({ default: '' }) form: string;
  @Prop({ default: '' }) strength: string;
  @Prop({ default: '' }) dose: string;
  @Prop({ required: true }) frequency: string;
  @Prop({ required: true }) duration: string;
  @Prop({ default: '' }) route: string;
  @Prop({ default: '' }) instructions: string;
  @Prop({ default: '' }) quantity: string;
  @Prop({ default: 0 }) refills: number;
}
export const OrderSetMedicineSchema =
  SchemaFactory.createForClass(OrderSetMedicine);

/**
 * A doctor's order set (Rx protocol), e.g. "Viral fever": diagnosis, medicines,
 * investigations and advice applied to a consultation in one click. Like the
 * rest of the vault it belongs to the login that made it, and holds no patient
 * details.
 */
@Schema({ timestamps: true, collection: 'doctor_order_sets' })
export class OrderSet {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  ownerUserId: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 80 }) name: string;

  @Prop({ type: [OrderSetDiagnosisSchema], default: [] })
  diagnoses: OrderSetDiagnosis[];

  @Prop({ type: [OrderSetMedicineSchema], default: [] })
  medicines: OrderSetMedicine[];

  @Prop({ type: [String], default: [] }) investigations: string[];

  @Prop({ default: '', maxlength: 2000 }) advice: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export type OrderSetDocument = HydratedDocument<OrderSet>;
export const OrderSetSchema = SchemaFactory.createForClass(OrderSet);
OrderSetSchema.index({ ownerUserId: 1, name: 1 });
