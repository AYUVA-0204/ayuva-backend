import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  AGE_BANDS,
  CASE_ROLES,
  CASE_SETTINGS,
  CASE_SEXES,
  CPD_CATEGORIES,
} from '../schemas/cpd.schema';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class SaveCpdActivityDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) title: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  organiser?: string;
  @ApiPropertyOptional({ example: 'Karnataka Medical Council' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  accreditingBody?: string;
  @ApiPropertyOptional({ enum: CPD_CATEGORIES })
  @IsOptional()
  @IsIn(CPD_CATEGORIES)
  category?: string;
  @ApiProperty({ example: 2 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  credits: number;
  @ApiProperty({ example: '2026-12-01' }) @Matches(DAY) date: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class SaveCaseLogDto {
  @ApiProperty({ example: '2026-12-01' }) @Matches(DAY) date: string;
  @ApiProperty({ enum: AGE_BANDS }) @IsIn(AGE_BANDS) ageBand: string;
  @ApiPropertyOptional({ enum: CASE_SEXES })
  @IsOptional()
  @IsIn(CASE_SEXES)
  sex?: string;
  @ApiProperty({ enum: CASE_SETTINGS }) @IsIn(CASE_SETTINGS) setting: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) diagnosis: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  procedure?: string;
  @ApiProperty({ enum: CASE_ROLES }) @IsIn(CASE_ROLES) role: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  outcome?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  learning?: string;
}

export class SaveCpdGoalDto {
  @ApiProperty({ example: 30 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  targetCredits: number;
  @ApiProperty({ example: '2026-01-01' }) @Matches(DAY) cycleStart: string;
  @ApiProperty({ example: '2030-12-31' }) @Matches(DAY) cycleEnd: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  council?: string;
}
