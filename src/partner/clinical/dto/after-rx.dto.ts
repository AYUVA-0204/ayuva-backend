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

  @ApiPropertyOptional({ type: CertificateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CertificateDto)
  certificate?: CertificateDto;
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
