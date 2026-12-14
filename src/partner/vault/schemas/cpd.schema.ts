import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export const CPD_CATEGORIES = [
  'conference',
  'workshop',
  'online',
  'journal',
  'teaching',
  'other',
] as const;
export const AGE_BANDS = [
  '<1',
  '1-5',
  '6-12',
  '13-17',
  '18-29',
  '30-44',
  '45-59',
  '60-74',
  '75+',
] as const;
export const CASE_SEXES = ['male', 'female', 'other', 'not_stated'] as const;
export const CASE_SETTINGS = [
  'opd',
  'ipd',
  'ot',
  'er',
  'icu',
  'teleconsult',
  'other',
] as const;
export const CASE_ROLES = [
  'performed',
  'assisted',
  'observed',
  'managed',
] as const;

/** A CPD / CME activity the doctor attended or gave, with the credits it carries. */
@Schema({ timestamps: true, collection: 'doctor_cpd_activities' })
export class CpdActivity {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  ownerUserId: Types.ObjectId;

  @Prop({ required: true, maxlength: 200 }) title: string;
  @Prop({ default: '', maxlength: 120 }) organiser: string;
  @Prop({ default: '', maxlength: 120 }) accreditingBody: string;
  @Prop({ type: String, enum: CPD_CATEGORIES, default: 'other' })
  category: string;
  @Prop({ required: true, min: 0, max: 100 }) credits: number;
  @Prop({ required: true }) date: Date;
  @Prop({ default: '', maxlength: 1000 }) notes: string;
}
export type CpdActivityDocument = HydratedDocument<CpdActivity>;
export const CpdActivitySchema = SchemaFactory.createForClass(CpdActivity);

/** One case for the doctor's logbook: de-identified (age band, no names or IDs). */
@Schema({ timestamps: true, collection: 'doctor_case_logs' })
export class CaseLogEntry {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  ownerUserId: Types.ObjectId;

  @Prop({ required: true }) date: Date;
  @Prop({ type: String, enum: AGE_BANDS, required: true }) ageBand: string;
  @Prop({ type: String, enum: CASE_SEXES, default: 'not_stated' }) sex: string;
  @Prop({ type: String, enum: CASE_SETTINGS, required: true }) setting: string;
  @Prop({ required: true, maxlength: 200 }) diagnosis: string;
  @Prop({ default: '', maxlength: 200 }) procedure: string;
  @Prop({ type: String, enum: CASE_ROLES, required: true }) role: string;
  @Prop({ default: '', maxlength: 200 }) outcome: string;
  @Prop({ default: '', maxlength: 1000 }) learning: string;
}
export type CaseLogEntryDocument = HydratedDocument<CaseLogEntry>;
export const CaseLogEntrySchema = SchemaFactory.createForClass(CaseLogEntry);

/** The doctor's credit target for their council's renewal cycle. */
@Schema({ timestamps: true, collection: 'doctor_cpd_goals' })
export class CpdGoal {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
  })
  ownerUserId: Types.ObjectId;

  @Prop({ required: true, min: 1, max: 1000 }) targetCredits: number;
  @Prop({ required: true }) cycleStart: Date;
  @Prop({ required: true }) cycleEnd: Date;
  @Prop({ default: '', maxlength: 120 }) council: string;
}
export type CpdGoalDocument = HydratedDocument<CpdGoal>;
export const CpdGoalSchema = SchemaFactory.createForClass(CpdGoal);
