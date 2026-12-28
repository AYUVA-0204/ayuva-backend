import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  BOOKING_KINDS,
  BOOKING_STATES,
  type BookingKind,
  type BookingState,
} from '../booking-feed';

export class QueryBookingFeedDto {
  @ApiPropertyOptional({ enum: BOOKING_KINDS })
  @IsOptional()
  @IsIn(BOOKING_KINDS)
  kind?: BookingKind;

  @ApiPropertyOptional({ enum: BOOKING_STATES })
  @IsOptional()
  @IsIn(BOOKING_STATES)
  state?: BookingState;

  @ApiPropertyOptional({ enum: ['IN', 'GB', 'AE'] })
  @IsOptional()
  @IsIn(['IN', 'GB', 'AE'])
  region?: string;

  @ApiPropertyOptional({
    description: 'Part of a hospital, clinic or lab name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;

  @ApiPropertyOptional({
    example: '2026-12-25',
    description: "One day's visits by time, instead of the newest bookings",
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date?: string;

  @ApiPropertyOptional({ description: '`next` from the page before' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z_[0-9a-f]{24}$/)
  before?: string;
}
