import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { RxItemDto } from '../../clinical/dto/clinical.dto';

export class VaultCitationDto {
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsString() @MaxLength(1000) authors?: string;
  @IsOptional() @IsString() @MaxLength(200) journal?: string;
  @IsOptional() @IsString() @MaxLength(10) year?: string;
  @IsOptional() @IsString() @MaxLength(20) volume?: string;
  @IsOptional() @IsString() @MaxLength(20) issue?: string;
  @IsOptional() @IsString() @MaxLength(40) pages?: string;
  @IsOptional() @IsString() @MaxLength(200) doi?: string;
  @IsOptional() @IsString() @MaxLength(20) pmid?: string;
  @IsOptional() @IsString() @MaxLength(20) pmcid?: string;
  @IsOptional() @IsString() @MaxLength(500) url?: string;
}

export class SaveVaultNoteDto {
  @ApiProperty({ example: 'Post-MI DAPT duration' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  body?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  @ApiPropertyOptional({ type: VaultCitationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => VaultCitationDto)
  citation?: VaultCitationDto;
}

export const RESEARCH_FILTERS = [
  'all',
  'pubmed',
  'cochrane',
  'guidelines',
  'reviews',
  'open',
] as const;
export type ResearchFilter = (typeof RESEARCH_FILTERS)[number];

export class ResearchQueryDto {
  @ApiProperty({ example: 'dual antiplatelet therapy duration' })
  @IsString()
  @MinLength(2)
  @MaxLength(300)
  q: string;

  @ApiPropertyOptional({ enum: RESEARCH_FILTERS })
  @IsOptional()
  @IsIn(RESEARCH_FILTERS)
  filter?: ResearchFilter;

  @ApiPropertyOptional({ description: 'nextCursor from the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;
}

/** Medicines to check against each other: no patient, so no allergies or lab values. */
export class DrugCheckDto {
  @ApiProperty({ type: [String], example: ['Apixaban', 'Clopilet 75'] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(120, { each: true })
  medicines: string[];
}

export class OrderSetDiagnosisDto {
  @ApiProperty({ example: '1D2Z' })
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  icd11: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  snomed?: string;

  @ApiProperty({ example: 'Viral fever' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  display: string;
}

/** An order set: diagnosis, medicines, investigations and advice for one click. */
export class SaveOrderSetDto {
  @ApiProperty({ example: 'Viral fever' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @ApiPropertyOptional({ type: [OrderSetDiagnosisDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => OrderSetDiagnosisDto)
  diagnoses?: OrderSetDiagnosisDto[];

  @ApiPropertyOptional({ type: [RxItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => RxItemDto)
  medicines?: RxItemDto[];

  @ApiPropertyOptional({ type: [String], example: ['CBC', 'Dengue NS1'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  investigations?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  advice?: string;
}
