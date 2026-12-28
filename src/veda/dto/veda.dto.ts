import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  VEDA_STATUSES,
  VEDA_TOPICS,
  type VedaCopy,
  type VedaStatus,
  type VedaTopic,
} from '../veda-rules';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class BrowseVedaDto {
  @ApiPropertyOptional({ enum: VEDA_TOPICS })
  @IsOptional()
  @IsIn(VEDA_TOPICS)
  topic?: VedaTopic;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;
}

export class ListVedaDto extends BrowseVedaDto {
  @ApiPropertyOptional({ enum: VEDA_STATUSES })
  @IsOptional()
  @IsIn(VEDA_STATUSES)
  status?: VedaStatus;
}

export class VedaSectionDto {
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(80) heading: string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(2000) body: string;
}

export class VedaCopyDto implements VedaCopy {
  @ApiProperty({ example: 'Amlodipine' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the entry a title' })
  @MaxLength(120)
  title: string;

  @ApiProperty({ example: 'Blood pressure tablet' })
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  subtitle: string;

  @ApiProperty({ description: 'Other words people search for' })
  @IsArray()
  @ArrayMaxSize(20)
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v))
      : value,
  )
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(40, { each: true })
  also: string[];

  @ApiProperty({ type: [VedaSectionDto] })
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => VedaSectionDto)
  sections: VedaSectionDto[];

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(600)
  caution: string;

  @ApiProperty({ description: 'What to search for under Book Lab Tests' })
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  test: string;
}

export class CreateVedaDto extends VedaCopyDto {
  @ApiProperty({ enum: VEDA_TOPICS })
  @IsIn(VEDA_TOPICS)
  topic: VedaTopic;
}

/** `rev` is the version the editor had on screen. */
export class VedaRevDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) rev: number;
}

export class SaveVedaDto extends VedaCopyDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
}

export class PublishVedaDto extends VedaRevDto {
  @ApiProperty({ example: 'Dr Asha Rao' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'Who checked this entry?' })
  @MaxLength(120)
  verifiedBy: string;

  @ApiProperty({ example: 'KMC 12345' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'Add their registration number' })
  @MaxLength(60)
  registration: string;
}

export class TakeDownVedaDto extends VedaRevDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(5, { message: 'Say why it is being taken down' })
  @MaxLength(300)
  reason: string;
}
