import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDate,
  IsIn,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  AD_PLACEMENTS,
  AD_REGIONS,
  AD_TARGETS,
  type AdPlacement,
  type AdRegion,
  type AdTargetKind,
} from '../ads-rules';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ActiveAdsDto {
  @ApiPropertyOptional({ enum: AD_PLACEMENTS })
  @IsOptional()
  @IsIn(AD_PLACEMENTS)
  placement?: AdPlacement;

  @ApiPropertyOptional({
    enum: AD_REGIONS,
    description: 'Left out by the app: the account or the phone tells',
  })
  @IsOptional()
  @IsIn(AD_REGIONS)
  region?: AdRegion;

  @ApiPropertyOptional({
    example: 'Asia/Kolkata',
    description: 'The phone’s time zone, for accounts with no country',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  tz?: string;
}

export class AdEventDto {
  @ApiProperty() @IsMongoId() id: string;
  @ApiProperty({ enum: ['seen', 'tapped'] })
  @IsIn(['seen', 'tapped'])
  type: 'seen' | 'tapped';
}

export class AdEventsDto {
  @ApiProperty({ type: [AdEventDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AdEventDto)
  events: AdEventDto[];
}

export class AdPeriodDto {
  @ApiPropertyOptional({ description: 'The last so many days; all when unset' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(366)
  days?: number;
}

export class AdTargetDto {
  @ApiProperty({ enum: AD_TARGETS }) @IsIn(AD_TARGETS) kind: AdTargetKind;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() refId?: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() labId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  url?: string;
}

/** The whole banner, as the editor has it. A draft may still lack parts. */
export class CreateAdDto {
  @ApiProperty({ example: 'Full body checkup at home' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the banner a title' })
  @MaxLength(60)
  title: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  subtitle: string;

  @ApiProperty({ example: 'Book now' })
  @Transform(trim)
  @IsString()
  @MaxLength(24)
  cta: string;

  @ApiProperty({ description: 'Empty for AYUVA’s own banners' })
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  sponsor: string;

  @ApiProperty({ enum: AD_PLACEMENTS })
  @IsIn(AD_PLACEMENTS)
  placement: AdPlacement;

  @ApiProperty({ enum: AD_REGIONS, isArray: true })
  @IsArray()
  @ArrayUnique()
  @IsIn(AD_REGIONS, { each: true })
  regions: AdRegion[];

  @ApiPropertyOptional({ description: 'From POST /admin/ads/images' })
  @IsOptional()
  @IsMongoId()
  imageId?: string;

  @ApiPropertyOptional({ type: AdTargetDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AdTargetDto)
  target?: AdTargetDto;

  @ApiPropertyOptional({ description: 'When it is launched, if unset' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startsAt?: Date;

  @ApiPropertyOptional({ description: 'Runs until paused, if unset' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endsAt?: Date;
}

export class SaveAdDto extends CreateAdDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
}

/** `rev` is the version the admin had on screen. */
export class AdRevDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) rev: number;
}

export class AdTargetSearchDto {
  @ApiProperty({ enum: ['test', 'provider'] })
  @IsIn(['test', 'provider'])
  kind: 'test' | 'provider';

  @ApiPropertyOptional({ description: 'A name, or the ID itself' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  search?: string;
}
