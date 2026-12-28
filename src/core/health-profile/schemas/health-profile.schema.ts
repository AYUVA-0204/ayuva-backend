import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import { User } from '../../users/schemas/user.schema';

export type HealthProfileDocument = HydratedDocument<HealthProfile>;

@Schema({ timestamps: true })
export class HealthProfile {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: User.name,
    required: true,
    unique: true,
    index: true,
  })
  userId: Types.ObjectId;

  // Derived from dateOfBirth when there is one; read the age through
  // patientAge() so it stays current after birthdays.
  @Prop({ required: true })
  age: number;

  @Prop()
  dateOfBirth?: Date;

  @Prop({ required: true })
  gender: string;

  @Prop({ type: [String], default: [] })
  conditions: string[];

  @Prop({ type: [String], default: [] })
  allergies: string[];

  // Shown to first responders on the app's SOS screen. Unset until the patient says.
  @Prop()
  bloodGroup?: string;

  // Which Emergency Card QR is valid (unset = the first). Making a new card raises it.
  @Prop()
  emergencyCard?: number;
}

export const HealthProfileSchema = SchemaFactory.createForClass(HealthProfile);
