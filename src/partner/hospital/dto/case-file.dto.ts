import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class AddCaseEntryDto {
  @ApiProperty({ enum: ['round', 'handover', 'procedure', 'care'] })
  @IsIn(['round', 'handover', 'procedure', 'care'])
  kind: 'round' | 'handover' | 'procedure' | 'care';

  @ApiPropertyOptional({
    example: 'Wound dressing',
    description: 'Required for a procedure',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  title?: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(8000)
  text: string;

  @ApiPropertyOptional({ description: 'When it happened, if not now' })
  @IsOptional()
  @IsISO8601()
  at?: string;
}

export class RequestOpinionDto {
  @ApiProperty() @IsMongoId() toMemberId: string;
  @ApiProperty({ description: 'The question for the specialist' })
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  question: string;
}

export class GiveOpinionDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(8000)
  text: string;
}

export class StrikeEntryDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason: string;
}

export class DoctorSummaryReadyDto {
  @ApiProperty({
    description: 'true marks the summary ready; false takes the mark back',
  })
  @IsBoolean()
  ready: boolean;
}

export class RecordMedicineUseDto {
  @ApiProperty({ enum: ['medicine', 'consumable'] })
  @IsIn(['medicine', 'consumable'])
  kind: 'medicine' | 'consumable';

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name: string;

  @ApiPropertyOptional({ example: '500 mg' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  dose?: string;

  @ApiPropertyOptional({ example: 'oral' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  route?: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000)
  quantity: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(30)
  unit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  batchNo?: string;

  @ApiProperty({ enum: ['given', 'held', 'refused', 'missed'] })
  @IsIn(['given', 'held', 'refused', 'missed'])
  outcome: 'given' | 'held' | 'refused' | 'missed';

  @ApiPropertyOptional({
    description: 'Required when a dose is held or refused',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  at?: string;
}

export class RequestConsentDto {
  @ApiProperty({ example: 'surgery' })
  @IsString()
  @MaxLength(40)
  template: string;

  @ApiPropertyOptional({
    description: 'The operation or procedure, when the form names one',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  procedure?: string;

  @ApiProperty({ enum: ['tablet', 'app'] })
  @IsIn(['tablet', 'app'])
  method: 'tablet' | 'app';
}

/** Sent with the signature image (multipart), so every value is a string. */
export class SignConsentDto {
  @ApiProperty()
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

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  witnessName?: string;
}

export class DecideConsentDto {
  @ApiProperty({ enum: ['signed', 'declined'] })
  @IsIn(['signed', 'declined'])
  decision: 'signed' | 'declined';

  @ApiPropertyOptional({
    description: 'Full name typed by the patient; required to sign',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  signerName?: string;
}
