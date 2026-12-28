import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class SaveInsuranceDto {
  @ApiProperty({ example: 'Star Health' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  insurer: string;

  @ApiPropertyOptional({ example: 'Medi Assist' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  tpa?: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(60)
  policyNumber: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  memberId?: string;
}
