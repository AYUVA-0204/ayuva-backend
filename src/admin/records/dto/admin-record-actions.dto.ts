import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MedicalRecordType } from '../../../core/records/schemas/medical-record.schema';

export class ViewRecordDto {
  @ApiProperty({
    example: 'Patient says the pharmacy bill is unreadable (ticket SUP-0142)',
    description: 'Kept with the view in Provider Access Logs',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(5, { message: 'Say why you need to open this document' })
  @MaxLength(300)
  reason: string;
}

export class ReprocessRecordDto {
  @ApiPropertyOptional({
    example: 'SUP-0142: report not showing in the vault',
    description: 'Shown in Audit Explorer',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ChangeRecordTypeDto {
  @ApiProperty({ enum: MedicalRecordType })
  @IsEnum(MedicalRecordType)
  type: MedicalRecordType;
}
