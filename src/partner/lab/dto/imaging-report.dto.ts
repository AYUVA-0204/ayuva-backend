import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class KeyImageDto {
  @IsString() @MaxLength(40) id: string;
  @IsOptional() @IsString() @MaxLength(200) caption?: string;
  @IsOptional() @IsBoolean() forPatient?: boolean;

  @ApiPropertyOptional({
    description: 'What the patient reads, in plain words',
  })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  patientNote?: string;
}

export class ImagingReportDto {
  @IsOptional() @IsString() @MaxLength(1000) indication?: string;
  @IsOptional() @IsString() @MaxLength(8000) findings?: string;
  @IsOptional() @IsString() @MaxLength(4000) impression?: string;

  @ApiPropertyOptional({
    description: 'Alerts the referring doctor the first time it is set',
  })
  @IsOptional()
  @IsBoolean()
  critical?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => KeyImageDto)
  keyImages?: KeyImageDto[];
}
