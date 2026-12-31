import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  LETTERHEAD_FONTS,
  LETTERHEAD_SIZES,
  LOGO_ALIGNMENTS,
} from '../../../common/pdf/simple-pdf';

/** Empty string clears a field. */
export class UpdateLetterheadDto {
  @ApiPropertyOptional({ example: 'Orange Labs & Diagnostics' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({ example: 'NABL accredited · Since 1998' })
  @IsOptional()
  @IsString()
  @MaxLength(140)
  tagline?: string;

  @ApiPropertyOptional({ example: '12 MG Road, Bengaluru 560001' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  addressLine?: string;

  @ApiPropertyOptional({ example: '+91 80 1234 5678 · care@orangelabs.in' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  contactLine?: string;

  @ApiPropertyOptional({ example: 'Reg. no. KA/1234 · GSTIN 29ABCDE1234F1Z5' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  registrationLine?: string;

  @ApiPropertyOptional({
    example: 'MC-2345',
    description: 'Accreditation or licence number (NABH, JCI, NABL…)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  nablNumber?: string;

  @ApiPropertyOptional({ example: 'Open 24x7 · Home collection available' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  footerNote?: string;

  @ApiPropertyOptional({ example: '#0e7c7b' })
  @IsOptional()
  @Matches(/^(#[0-9a-fA-F]{6})?$/, {
    message: 'accentColor must be like #0e7c7b',
  })
  accentColor?: string;

  @ApiPropertyOptional({ enum: LETTERHEAD_FONTS })
  @IsOptional()
  @IsIn(['', ...LETTERHEAD_FONTS])
  fontFamily?: string;

  @ApiPropertyOptional({ enum: LETTERHEAD_SIZES })
  @IsOptional()
  @IsIn(['', ...LETTERHEAD_SIZES])
  fontSize?: string;

  @ApiPropertyOptional({
    example: '#4b5563',
    description: 'Colour of the lines under the name',
  })
  @IsOptional()
  @Matches(/^(#[0-9a-fA-F]{6})?$/, {
    message: 'textColor must be like #4b5563',
  })
  textColor?: string;

  @ApiPropertyOptional({ enum: LOGO_ALIGNMENTS })
  @IsOptional()
  @IsIn(['', ...LOGO_ALIGNMENTS])
  logoAlign?: string;
}
