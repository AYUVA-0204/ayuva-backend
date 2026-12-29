import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { OptionalDepartment } from '../../departments/department.dto';
import { SITE_TEMPLATES } from '../ot-forms';
import {
  ANAESTHESIA_TYPES,
  OT_PRIORITIES,
  OT_SIDES,
  PAC_FITNESS,
} from '../schemas/ot.schema';
import { RecordVitalsDto } from './telemetry.dto';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Forms sent with a signature are multipart, so booleans arrive as text and a list of one as a single value. */
const toBool = ({ value }: { value: unknown }) =>
  value === undefined ? undefined : value === true || value === 'true';
const toList = ({ value }: { value: unknown }) =>
  value === undefined
    ? undefined
    : (Array.isArray(value) ? value : [value]).map((v: unknown) =>
        typeof v === 'string' ? v.trim() : v,
      );

export const OT_ROOM_TYPES = [
  'general',
  'orthopaedic',
  'cardiac',
  'neuro',
  'obstetric',
  'ophthalmic',
  'ent',
  'urology',
  'cath_lab_endoscopy',
  'oncology',
  'plastic_reconstructive',
  'emergency_septic',
  'minor',
  'other',
] as const;

export class CreateOtRoomDto {
  @ApiProperty({ example: 'OT 1' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name: string;
  @ApiPropertyOptional({ enum: OT_ROOM_TYPES })
  @IsOptional()
  @IsIn(OT_ROOM_TYPES)
  type?: string;
}

export class UpdateOtRoomDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name?: string;
  @ApiPropertyOptional({ enum: OT_ROOM_TYPES })
  @IsOptional()
  @IsIn(OT_ROOM_TYPES)
  type?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class BookOtCaseDto {
  @ApiProperty() @IsMongoId() roomId: string;
  @ApiProperty() @IsISO8601() start: string;
  @ApiProperty() @IsInt() @Min(15) @Max(1440) durationMinutes: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  patientName?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(130) age?: number;
  @ApiPropertyOptional({ enum: ['female', 'male', 'other'] })
  @IsOptional()
  @IsIn(['female', 'male', 'other'])
  gender?: string;
  @ApiPropertyOptional({
    description: 'Inpatient admission the case belongs to',
  })
  @IsOptional()
  @IsMongoId()
  admissionId?: string;
  @ApiPropertyOptional({ description: 'Linked patient user ID' })
  @IsOptional()
  @IsMongoId()
  patientId?: string;

  @ApiProperty({ example: 'Total knee replacement' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  procedure: string;
  @ApiPropertyOptional({ enum: OT_SIDES })
  @IsOptional()
  @IsIn(OT_SIDES)
  side?: string;
  @ApiPropertyOptional({ enum: OT_PRIORITIES })
  @IsOptional()
  @IsIn(OT_PRIORITIES)
  priority?: string;
  @OptionalDepartment() department?: string;

  @ApiProperty() @IsMongoId() surgeonMemberId: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  anaesthetistMemberId?: string;
  @ApiPropertyOptional({ enum: ANAESTHESIA_TYPES })
  @IsOptional()
  @IsIn(ANAESTHESIA_TYPES)
  anaesthesia?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  assistants?: string[];
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({
    description: 'Book even though a team member is off the duty roster',
  })
  @IsOptional()
  @IsBoolean()
  allowOffRoster?: boolean;
}

export class UpdateOtCaseDto extends PartialType(BookOtCaseDto) {}

export const OT_STAGES = [
  'scheduled',
  'pre_op',
  'in_theatre',
  'recovery',
  'completed',
  'cancelled',
  'postponed',
] as const;

export class OtStageDto {
  @ApiProperty({ enum: OT_STAGES })
  @IsIn(OT_STAGES)
  to: (typeof OT_STAGES)[number];
  @ApiPropertyOptional({ description: 'Required to cancel or postpone' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;

  @ApiPropertyOptional({
    description:
      'Emergency override: the clinical reason for Wheels In while the pre-op checklist still needs something. Kept in the case history and the audit trail',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(10, {
    message:
      'Write the clinical reason for the emergency override (at least 10 characters)',
  })
  @MaxLength(300)
  overrideReason?: string;
}

export class OtPreOpTicksDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() consent?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() siteMarked?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() fasting?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() anaesthesiaCheck?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bloodArranged?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() investigations?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allergiesReviewed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() implantsReady?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() antibiotic?: boolean;
}

export class OtChecklistDto {
  @ApiPropertyOptional({ type: OtPreOpTicksDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => OtPreOpTicksDto)
  preOp?: OtPreOpTicksDto;
  @ApiPropertyOptional({ description: 'WHO Sign In done' })
  @IsOptional()
  @IsBoolean()
  signIn?: boolean;
  @ApiPropertyOptional({ description: 'WHO Time Out done' })
  @IsOptional()
  @IsBoolean()
  timeOut?: boolean;
  @ApiPropertyOptional({ description: 'WHO Sign Out done' })
  @IsOptional()
  @IsBoolean()
  signOut?: boolean;
}

export const OT_TIME_FIELDS = [
  'wheeledIn',
  'anaesthesiaStart',
  'incision',
  'closure',
  'wheeledOut',
  'recoveryIn',
  'recoveryOut',
] as const;

export class OtTimeDto {
  @ApiProperty({ enum: OT_TIME_FIELDS })
  @IsIn(OT_TIME_FIELDS)
  field: (typeof OT_TIME_FIELDS)[number];
  @ApiPropertyOptional({ description: 'Default now' })
  @IsOptional()
  @IsISO8601()
  at?: string;
}

export const OT_DISPOSITIONS = ['ward', 'icu', 'hdu', 'home', 'other'] as const;

export class OtPostOpDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(300)
  procedureDone: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  findings?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  complications?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20000)
  bloodLossMl?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  implants?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  specimens?: string;
  @ApiProperty({ enum: OT_DISPOSITIONS })
  @IsIn(OT_DISPOSITIONS)
  disposition: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  instructions?: string;
}

export class OtIntraOpDto {
  @ApiPropertyOptional({ description: 'Increment/decrement estimated blood loss (mL)' })
  @IsOptional()
  @IsInt()
  @Min(-5000)
  @Max(5000)
  eblDeltaMl?: number;
  @ApiPropertyOptional({ description: 'Set estimated blood loss (mL)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30000)
  eblMl?: number;
  @ApiPropertyOptional({ description: 'Increment/decrement IV fluids given (mL)' })
  @IsOptional()
  @IsInt()
  @Min(-5000)
  @Max(5000)
  ivFluidDeltaMl?: number;
  @ApiPropertyOptional({ description: 'Set IV fluids given (mL)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50000)
  ivFluidMl?: number;
  @ApiPropertyOptional({ description: 'Increment/decrement urine output (mL)' })
  @IsOptional()
  @IsInt()
  @Min(-5000)
  @Max(5000)
  urineDeltaMl?: number;
  @ApiPropertyOptional({ description: 'Set urine output (mL)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20000)
  urineOutputMl?: number;
  @ApiPropertyOptional({
    description: 'Scrub nurse surgical count (swabs / needles / instruments) verification',
  })
  @IsOptional()
  @IsBoolean()
  surgicalCountVerified?: boolean;
  @ApiPropertyOptional({ description: 'Optional note e.g. 2 Units PRBC ready (Fridge 2)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  bloodUnitsNote?: string;
}

/** The surgical consent sheet, sent with both signature images. */
export class SignOtConsentDto {
  @ApiProperty({ description: 'The operation as the sheet named it' })
  @IsString()
  @MaxLength(160)
  procedure: string;
  @ApiProperty({ enum: OT_SIDES }) @IsIn(OT_SIDES) side: string;
  @ApiProperty({ type: [String], description: 'The risks that were explained' })
  @Transform(toList)
  @IsArray()
  @ArrayMinSize(1, { message: 'List the risks that were explained' })
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(250, { each: true })
  risks: string[];
  @ApiProperty({ description: 'The patient or next of kin who signed' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  signerName: string;
  @ApiProperty({ example: 'self' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  relationship: string;
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  surgeonName: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  witnessName?: string;
}

export class OtSiteMarkDto {
  @ApiProperty({ enum: SITE_TEMPLATES })
  @IsIn(SITE_TEMPLATES)
  template: string;
  @ApiProperty({
    type: [Number],
    description: 'Flat [x0, y0, x1, y1, …] on the 400 × 500 body outline',
  })
  @IsArray()
  @ArrayMinSize(2, { message: 'Mark the site on the diagram' })
  @ArrayMaxSize(24)
  @IsNumber({ maxDecimalPlaces: 1 }, { each: true })
  @Min(0, { each: true })
  @Max(500, { each: true })
  marks: number[];
  @ApiProperty({
    enum: OT_SIDES,
    description: 'The booked side the surgeon checked the marks against',
  })
  @IsIn(OT_SIDES)
  side: string;
  @ApiProperty({ example: 'Dr Rao' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  markedByName: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  note?: string;
}

/** The pre-anaesthesia check, sent with the anaesthetist's signature image. */
export class SignOtPacDto {
  @ApiProperty({ minimum: 1, maximum: 5, description: 'ASA grade I to V' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  asa: number;
  @ApiProperty({ minimum: 1, maximum: 4, description: 'Mallampati I to IV' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(4)
  mallampati: number;
  @ApiProperty({ description: 'Fasting (NPO) checked with the patient' })
  @Transform(toBool)
  @IsBoolean()
  npoVerified: boolean;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(100, { each: true })
  allergies?: string[];
  @ApiPropertyOptional({ description: 'The patient was asked and has none' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  noKnownAllergies?: boolean;
  @ApiProperty({ enum: PAC_FITNESS }) @IsIn(PAC_FITNESS) fitness: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes?: string;
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  anaesthetistName: string;
}

export class OtAntibioticDto {
  @ApiProperty({ example: 'Cefazolin' })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  name: string;
  @ApiPropertyOptional({ example: '2 g IV' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  dose?: string;
  @ApiPropertyOptional({ description: 'When it was given; default now' })
  @IsOptional()
  @IsISO8601()
  at?: string;
  @ApiPropertyOptional({
    description: "Hours until the next dose; leave out if it isn't repeated",
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0.5)
  @Max(24)
  redoseHours?: number;
  @ApiPropertyOptional({
    description: 'The allergy warning was read and it is given anyway',
  })
  @IsOptional()
  @IsBoolean()
  allergyConfirmed?: boolean;
}

/** Readings typed on the wall screen, within the same limits as the ward chart. */
export class OtVitalsDto extends PickType(RecordVitalsDto, [
  'hr',
  'systolic',
  'diastolic',
  'spo2',
  'etco2',
  'rr',
  'tempC',
] as const) {}

export class OtCasesQueryDto {
  @ApiProperty() @IsISO8601() from: string;
  @ApiProperty() @IsISO8601() to: string;
}

export class OtAvailabilityQueryDto {
  @ApiProperty({ example: '2026-11-05' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date: string;
}

export class OtLogConsumableDto {
  @ApiProperty() @IsMongoId() itemId: string;
  @ApiProperty() @IsInt() @Min(1) @Max(10_000) quantity: number;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() batchId?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  serials?: string[];
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000_000)
  unitPrice?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;
}

export const OT_SHIFT_PRESETS = ['morning', 'afternoon', 'on_call'] as const;

export class OtShiftBlockDto {
  @ApiProperty({ example: '07:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  start: string;
  @ApiProperty({ example: '14:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  end: string;
}

export class OtDoctorShiftDto {
  @ApiProperty({ example: '2026-11-05' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date: string;
  @ApiPropertyOptional({ type: [String], enum: OT_SHIFT_PRESETS })
  @IsOptional()
  @IsArray()
  @IsIn(OT_SHIFT_PRESETS, { each: true })
  shifts?: (typeof OT_SHIFT_PRESETS)[number][];
  @ApiPropertyOptional({ type: [OtShiftBlockDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => OtShiftBlockDto)
  blocks?: OtShiftBlockDto[];
}
