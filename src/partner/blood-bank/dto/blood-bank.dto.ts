import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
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
import { RecordVitalsDto } from '../../hospital/dto/telemetry.dto';
import {
  BLOOD_COMPONENTS,
  BLOOD_GROUPS,
  STORAGE_KINDS,
  TTI_TESTS,
  type BloodComponent,
  type BloodGroup,
  type StorageKind,
  type TtiResult,
  type TtiTest,
} from '../blood-rules';
import {
  DONATION_SOURCES,
  REQUEST_PRIORITIES,
  REQUEST_SOURCES,
  type DonationSource,
  type RequestPriority,
  type RequestSource,
} from '../schemas/blood-bank.schema';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** What a barcode label or a hand-typed bag number can hold. */
const BAG = /^#?[A-Za-z0-9][A-Za-z0-9 ./_-]{1,39}$/;
const BAG_MESSAGE =
  'The bag number is 2–40 letters, digits or - _ . / characters';

function Bag() {
  return (target: object, key: string) => {
    ApiProperty({ example: 'BB-409' })(target, key);
    Transform(trim)(target, key);
    Matches(BAG, { message: BAG_MESSAGE })(target, key);
  };
}

function OptionalText(max: number, example?: string) {
  return (target: object, key: string) => {
    ApiPropertyOptional(example ? { example } : {})(target, key);
    IsOptional()(target, key);
    Transform(trim)(target, key);
    IsString()(target, key);
    MaxLength(max)(target, key);
  };
}

function Rupees() {
  return (target: object, key: string) => {
    ApiPropertyOptional({ description: 'Rupees; 0 = not charged' })(
      target,
      key,
    );
    IsOptional()(target, key);
    IsNumber({ maxDecimalPlaces: 2 })(target, key);
    Min(0)(target, key);
    Max(1_000_000)(target, key);
  };
}

function Celsius() {
  return (target: object, key: string) => {
    ApiPropertyOptional()(target, key);
    IsOptional()(target, key);
    IsNumber({ maxDecimalPlaces: 1 })(target, key);
    Min(-100)(target, key);
    Max(60)(target, key);
  };
}

export class BloodSettingsDto {
  @OptionalText(80, 'KA/BB/2024/117') licenceNo?: string;
  @ApiPropertyOptional({ description: 'YYYY-MM-DD, or "" to clear' })
  @IsOptional()
  @Matches(/^$|^\d{4}-\d{2}-\d{2}$/)
  licenceValidUntil?: string;

  @Rupees() crossMatchFee?: number;
  @Rupees() wholeBloodPrice?: number;
  @Rupees() prbcPrice?: number;
  @Rupees() plateletsPrice?: number;
  @Rupees() ffpPrice?: number;

  @Celsius() fridgeMinC?: number;
  @Celsius() fridgeMaxC?: number;
  @Celsius() freezerMaxC?: number;
  @Celsius() agitatorMinC?: number;
  @Celsius() agitatorMaxC?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  alertDelayMinutes?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  expiryAlertDays?: number;
}

export class NewBagDto {
  @ApiProperty({ enum: BLOOD_COMPONENTS })
  @IsIn(BLOOD_COMPONENTS)
  component: BloodComponent;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(1000)
  volumeMl?: number;
  @ApiPropertyOptional({
    description: 'YYYY-MM-DD; worked out from the component when left out',
  })
  @IsOptional()
  @Matches(YMD)
  expiryDate?: string;
}

export class RegisterDonationDto {
  @ApiProperty({ enum: DONATION_SOURCES })
  @IsIn(DONATION_SOURCES)
  source: DonationSource;
  @Bag() bagNo: string;
  @OptionalText(40) batchNo?: string;
  @ApiProperty({ enum: BLOOD_GROUPS })
  @IsIn(BLOOD_GROUPS)
  group: BloodGroup;
  @ApiProperty({ description: 'YYYY-MM-DD' })
  @Matches(YMD)
  collectedOn: string;

  @OptionalText(120) donorName?: string;
  // National donor limits: 18 to 65 years.
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(18, { message: 'A donor must be at least 18' })
  @Max(65, { message: 'A donor can be at most 65' })
  donorAge?: number;
  @ApiPropertyOptional({ enum: ['female', 'male', 'other'] })
  @IsOptional()
  @IsIn(['female', 'male', 'other'])
  donorGender?: string;
  @OptionalText(20) donorPhone?: string;
  @OptionalText(120) replacementFor?: string;
  @OptionalText(160) supplierName?: string;
  @OptionalText(80) supplierLicenceNo?: string;

  @ApiProperty({ type: [NewBagDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ArrayUnique((b: NewBagDto) => b.component)
  @ValidateNested({ each: true })
  @Type(() => NewBagDto)
  bags: NewBagDto[];
}

/** A bag bought in from another blood bank, already screened there. */
export class ReceiveBagDto {
  @Bag() bagNo: string;
  @ApiProperty({ example: 'Red Cross Blood Centre' })
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'Name the blood bank the bag came from' })
  @MaxLength(160)
  supplierName: string;
  @OptionalText(80) supplierLicenceNo?: string;
  @ApiProperty({ enum: BLOOD_GROUPS })
  @IsIn(BLOOD_GROUPS)
  group: BloodGroup;
  @ApiProperty({ enum: BLOOD_COMPONENTS })
  @IsIn(BLOOD_COMPONENTS)
  component: BloodComponent;
  @ApiProperty({ description: 'YYYY-MM-DD, as printed on the bag' })
  @Matches(YMD, { message: 'Enter the expiry date printed on the bag' })
  expiryDate: string;
  @ApiPropertyOptional({ description: 'The fridge, freezer or agitator' })
  @IsOptional()
  @IsMongoId()
  storageId?: string;
  @OptionalText(40, 'Shelf 2') slot?: string;
  @ApiProperty({
    description: 'Someone here read the supplier’s test results on the bag',
  })
  @Equals(true, {
    message:
      'Check on the bag that all five infection tests are non-reactive first',
  })
  screened: boolean;
}

export const SPLIT_INTO = ['prbc', 'platelets', 'ffp'] as const;

export class ReleaseDonationDto {
  @ApiPropertyOptional({
    enum: SPLIT_INTO,
    isArray: true,
    description: 'Components to make of it; left out, it is released as it is',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(SPLIT_INTO, { each: true })
  splitInto?: (typeof SPLIT_INTO)[number][];
}

export class ScreeningResultDto {
  @ApiProperty({ enum: TTI_TESTS }) @IsIn(TTI_TESTS) test: TtiTest;
  @ApiProperty({
    enum: ['non_reactive', 'reactive', 'pending'],
    description:
      'pending takes back a mark made by mistake; a reactive result is final',
  })
  @IsIn(['non_reactive', 'reactive', 'pending'])
  result: TtiResult;
}

export class DonationsQueryDto {
  @ApiPropertyOptional({ enum: ['quarantine', 'released', 'reactive', 'all'] })
  @IsOptional()
  @IsIn(['quarantine', 'released', 'reactive', 'all'])
  status?: 'quarantine' | 'released' | 'reactive' | 'all';
  @OptionalText(80) q?: string;
}

export class UnitsQueryDto {
  @ApiPropertyOptional({
    enum: ['usable', 'held', 'quarantine', 'expired', 'in_house', 'used'],
  })
  @IsOptional()
  @IsIn(['usable', 'held', 'quarantine', 'expired', 'in_house', 'used'])
  view?: 'usable' | 'held' | 'quarantine' | 'expired' | 'in_house' | 'used';
  @ApiPropertyOptional({ enum: BLOOD_GROUPS })
  @IsOptional()
  @IsIn(BLOOD_GROUPS)
  group?: BloodGroup;
  @ApiPropertyOptional({ enum: BLOOD_COMPONENTS })
  @IsOptional()
  @IsIn(BLOOD_COMPONENTS)
  component?: BloodComponent;
  @OptionalText(60) q?: string;
}

export const DISCARD_REASONS = [
  'expired',
  'reactive',
  'damaged',
  'cold_chain',
  'other',
] as const;

export class DiscardBagDto {
  @ApiProperty({ enum: DISCARD_REASONS })
  @IsIn(DISCARD_REASONS)
  reason: (typeof DISCARD_REASONS)[number];
  @OptionalText(300) note?: string;
}

export class MoveBagDto {
  @ApiProperty() @IsMongoId() storageId: string;
  @OptionalText(40, 'Shelf 2') slot?: string;
}

export class CreateStorageDto {
  @ApiProperty({ example: 'Blood Fridge 1' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name: string;
  @ApiProperty({ enum: STORAGE_KINDS })
  @IsIn(STORAGE_KINDS)
  kind: StorageKind;
}

export class UpdateStorageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class TemperatureDto {
  @ApiProperty({ example: 4.2 })
  @IsNumber()
  @Min(-100)
  @Max(60)
  tempC: number;
  @ApiPropertyOptional({ description: 'When it was read; default now' })
  @IsOptional()
  @IsISO8601()
  at?: string;
}

/** What a fridge or freezer sensor posts. */
export class SensorReadingsDto {
  @ApiProperty({ type: [TemperatureDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TemperatureDto)
  readings: TemperatureDto[];
}

export class AcknowledgeDto {
  @OptionalText(300) note?: string;
}

export class ExternalHospitalDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name: string;
  @OptionalText(120) contactName?: string;
  @OptionalText(20) phone?: string;
  @OptionalText(300) address?: string;
  @OptionalText(20) gstin?: string;
}

export class RequestBloodDto {
  @ApiProperty({ enum: REQUEST_SOURCES })
  @IsIn(REQUEST_SOURCES)
  source: RequestSource;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() admissionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() otCaseId?: string;
  @ApiPropertyOptional({ type: ExternalHospitalDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ExternalHospitalDto)
  hospital?: ExternalHospitalDto;
  @ApiPropertyOptional({
    description: "The other hospital's patient name or reference",
  })
  @OptionalText(120)
  patientName?: string;

  @ApiProperty({ enum: BLOOD_COMPONENTS })
  @IsIn(BLOOD_COMPONENTS)
  component: BloodComponent;
  @ApiProperty() @IsInt() @Min(1) @Max(20) units: number;
  @ApiPropertyOptional({
    enum: BLOOD_GROUPS,
    description: 'Left out when it is not known yet',
  })
  @IsOptional()
  @IsIn(BLOOD_GROUPS)
  group?: BloodGroup;
  @ApiPropertyOptional({ enum: REQUEST_PRIORITIES })
  @IsOptional()
  @IsIn(REQUEST_PRIORITIES)
  priority?: RequestPriority;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() neededBy?: string;
  @OptionalText(300) indication?: string;
}

export class RequestsQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'closed', 'all'] })
  @IsOptional()
  @IsIn(['open', 'closed', 'all'])
  view?: 'open' | 'closed' | 'all';
  @ApiPropertyOptional() @IsOptional() @IsMongoId() admissionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() otCaseId?: string;
  @OptionalText(80) q?: string;
}

/** One patient's stay or operation. */
export class PatientQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsMongoId() admissionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() otCaseId?: string;
}

export class SuggestionsQueryDto {
  @ApiPropertyOptional({
    enum: BLOOD_GROUPS,
    description: "The group just read from the patient's sample",
  })
  @IsOptional()
  @IsIn(BLOOD_GROUPS)
  group?: BloodGroup;
}

export class ReadingsQueryDto {
  @ApiPropertyOptional({ description: 'How far back; default 24' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24 * 31)
  hours?: number;
}

export class CrossMatchDto {
  @Bag() bagNo: string;
  @ApiProperty({ description: 'The laboratory cross-match (or group check)' })
  @IsBoolean()
  compatible: boolean;
  @ApiPropertyOptional({
    enum: BLOOD_GROUPS,
    description: "The patient's group as tested from their sample",
  })
  @IsOptional()
  @IsIn(BLOOD_GROUPS)
  patientGroup?: BloodGroup;
  @ApiPropertyOptional({
    description:
      'Needed when the tested group differs from an earlier result, or for out-of-group platelets',
  })
  @OptionalText(300)
  note?: string;
}

export class BagDto {
  @Bag() bagNo: string;
}

export class IssueBagDto extends BagDto {
  @OptionalText(120) handedTo?: string;
}

export class ReturnBagDto extends BagDto {
  @ApiProperty({
    description:
      'Kept at its storage temperature the whole time. If not, the bag is discarded',
  })
  @IsBoolean()
  coldChainKept: boolean;
}

export class CancelRequestDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason: string;
}

export class DispatchDto {
  @OptionalText(120) handedTo?: string;
}

export class BagCheckDto extends BagDto {
  @ApiPropertyOptional() @IsOptional() @IsMongoId() admissionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() otCaseId?: string;
}

export class TransfusionVitalsDto extends OmitType(RecordVitalsDto, [
  'takenAt',
] as const) {}

export class StartTransfusionDto extends BagCheckDto {
  @ApiProperty({
    description:
      "The patient's name and number were checked against the wristband",
  })
  @Equals(true, {
    message: "Check the patient's name and number against the wristband first",
  })
  identityChecked: boolean;
  @OptionalText(120) checkedWith?: string;
  @ApiProperty({ type: TransfusionVitalsDto })
  @ValidateNested()
  @Type(() => TransfusionVitalsDto)
  vitals: TransfusionVitalsDto;
}

export class EndTransfusionDto {
  @ApiProperty({ type: TransfusionVitalsDto })
  @ValidateNested()
  @Type(() => TransfusionVitalsDto)
  vitals: TransfusionVitalsDto;
  @ApiProperty({ enum: ['completed', 'stopped'] })
  @IsIn(['completed', 'stopped'])
  outcome: 'completed' | 'stopped';
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  volumeMl?: number;
  @ApiPropertyOptional({
    description: 'What happened, if the patient reacted; needed when stopped',
  })
  @OptionalText(500)
  reaction?: string;
}

export class PayInvoiceDto {
  @ApiProperty({ enum: ['cash', 'card', 'upi', 'bank_transfer', 'cheque'] })
  @IsIn(['cash', 'card', 'upi', 'bank_transfer', 'cheque'])
  method: string;
  @OptionalText(80) reference?: string;
}
