import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateAppointmentDto {
  @ApiProperty({
    description: 'Provider profile the appointment is booked with (FR-7.1)',
  })
  @IsMongoId()
  providerId: string;

  @ApiProperty({ description: 'Selected AppointmentSlot (FR-7.2)' })
  @IsMongoId()
  slotId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  itemTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  visitType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  preparation?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  patientName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  passId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  price?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  cashback?: number;

  @ApiPropertyOptional({ description: 'What it is for, e.g. the test picked' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;

  @ApiPropertyOptional({
    enum: ['in_person', 'video'],
    description:
      'In person (the default) or a video consultation; video only with a provider that offers it',
  })
  @IsOptional()
  @IsIn(['in_person', 'video'])
  consultMode?: 'in_person' | 'video';
}
