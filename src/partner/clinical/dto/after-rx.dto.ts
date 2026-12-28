import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CertificateDto {
  @ApiProperty({
    enum: ['sick', 'fitness', 'travel'],
    description:
      'Sick leave, fitness to resume duty, or fitness for travel / sports',
  })
  @IsIn(['sick', 'fitness', 'travel'])
  kind: 'sick' | 'fitness' | 'travel';

  @ApiProperty({ example: '2026-12-04' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from: string;

  @ApiPropertyOptional({ description: 'Days of rest' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(180)
  days?: number;

  @ApiPropertyOptional({
    description: 'Sick leave: the day they are fit to resume duty',
    example: '2026-12-08',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  resumeOn?: string;

  @ApiPropertyOptional({
    enum: ['diagnosis', 'confidential'],
    description:
      'diagnosis prints the condition; confidential prints an HR summary without it',
  })
  @IsOptional()
  @IsIn(['diagnosis', 'confidential'])
  privacy?: 'diagnosis' | 'confidential';

  @ApiPropertyOptional({
    description: 'Travel / sports: what they are fit for',
    example: 'air travel',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  purpose?: string;
}

export class AfterRxDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() tests?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() followUp?: boolean;

  @ApiPropertyOptional({
    description:
      "Send the visit in three plain-English points to the patient's app (rule-based, no AI)",
  })
  @IsOptional()
  @IsBoolean()
  summary?: boolean;

  @ApiPropertyOptional({ type: CertificateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CertificateDto)
  certificate?: CertificateDto;
}

export class PlainSummaryItemDto {
  @IsString() @MaxLength(200) medicine: string;
  @IsOptional() @IsString() @MaxLength(100) strength?: string;
  @IsOptional() @IsString() @MaxLength(100) frequency?: string;
  @IsOptional() @IsString() @MaxLength(100) duration?: string;
  @IsOptional() @IsString() @MaxLength(500) instructions?: string;
}

/** The unsigned prescription on screen, for the preview of the patient's three points. */
export class PlainSummaryDto {
  @ApiProperty({ type: [String], description: 'Diagnosis names as shown' })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  diagnoses: string[];

  @ApiProperty({ type: [PlainSummaryItemDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PlainSummaryItemDto)
  items: PlainSummaryItemDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  investigations?: string[];

  @ApiPropertyOptional({ example: '2026-12-21' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  followUpDate?: string;
}

export class StockLineDto {
  @IsString() @MaxLength(120) medicine: string;
  @IsOptional() @IsString() @MaxLength(60) strength?: string;
}

export class StockCheckDto {
  @ApiProperty({ type: [StockLineDto] })
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => StockLineDto)
  items: StockLineDto[];
}
