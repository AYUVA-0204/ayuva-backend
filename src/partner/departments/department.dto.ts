import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { departmentName } from '../../core/providers/medical-names';

const MAX_LENGTH = 80;

/** An optional department on any form: the standard spelling if it has one, else title case. */
export const OptionalDepartment = () =>
  applyDecorators(
    ApiPropertyOptional({ example: 'Cardiology' }),
    IsOptional(),
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? departmentName(value) : value,
    ),
    IsString(),
    MaxLength(MAX_LENGTH),
  );

const Name = () =>
  applyDecorators(
    ApiProperty({ example: 'Pain & Palliative Care' }),
    IsString(),
    MaxLength(MAX_LENGTH),
    Matches(/\p{L}/u, { message: 'Type the name of the department' }),
  );

export class AddDepartmentDto {
  @Name() name: string;

  @ApiPropertyOptional({
    description:
      'Add it even though it looks like a standard department (NICU beside Neonatology)',
  })
  @IsOptional()
  @IsBoolean()
  separate?: boolean;
}

export class RemoveDepartmentDto {
  @Name() name: string;
}

export class MergeDepartmentDto {
  @Name() from: string;
  @Name() into: string;
}
