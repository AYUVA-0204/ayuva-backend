import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  BILL_KINDS,
  type BillKind,
} from '../../partner/billshare/bill-link.schema';
import { HANDOFF_REASONS, type HandoffReason } from '../support-rules';

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/** Longest single message, on either side of the chat. */
export const MAX_TEXT = 2000;
/** The bot's answers can run longer than what people type. */
const MAX_LINE = 4000;
const MAX_LINES = 80;

export class TranscriptLineDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  from: 'user' | 'assistant';

  @ApiProperty()
  @IsString()
  @MaxLength(MAX_LINE)
  text: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  at?: string;
}

export class OpenTicketDto {
  @ApiProperty({
    enum: HANDOFF_REASONS,
    description: 'What the help bot said when it stepped aside',
  })
  @IsIn(HANDOFF_REASONS)
  reason: HandoffReason;

  @ApiProperty({ type: [TranscriptLineDto] })
  @IsArray()
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => TranscriptLineDto)
  transcript: TranscriptLineDto[];

  @ApiPropertyOptional({ example: 'Health Passport' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  screen?: string;

  @ApiPropertyOptional({
    description: 'Patient app: the family profile on screen, if not their own',
  })
  @IsOptional()
  @IsMongoId()
  aboutId?: string;
}

export class SendMessageDto {
  @ApiProperty()
  @Trim()
  @IsString()
  @Length(1, MAX_TEXT, {
    message: `Write a message of up to ${MAX_TEXT} characters`,
  })
  text: string;
}

export class AskPortalHelpDto {
  @ApiProperty({ example: 'How do I void a receipt?' })
  @Trim()
  @IsString()
  @Length(1, MAX_TEXT)
  text: string;

  @ApiPropertyOptional({ description: 'What they asked just before' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(MAX_TEXT)
  previous?: string;
}

export const QUEUES = ['all', 'urgent', 'billing', 'partner'] as const;
export type Queue = (typeof QUEUES)[number];

export class QueueQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'resolved'] })
  @IsOptional()
  @IsIn(['open', 'resolved'])
  state?: 'open' | 'resolved';

  @ApiPropertyOptional({ enum: QUEUES })
  @IsOptional()
  @IsIn(QUEUES)
  queue?: Queue;

  @ApiPropertyOptional({ example: 'IN' })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  region?: string;
}

export class ResolveTicketDto {
  @ApiProperty({ example: 'Re-read the report; it opens now.' })
  @Trim()
  @IsString()
  @Length(5, 500, { message: 'Say in a few words what was done' })
  note: string;
}

export class FindBillDto {
  @ApiProperty({ example: 'RCPT-000142' })
  @Trim()
  @IsString()
  @Length(3, 40)
  number: string;
}

export class SendReceiptDto {
  @ApiProperty({ enum: BILL_KINDS })
  @IsIn(BILL_KINDS)
  kind: BillKind;

  @ApiProperty()
  @IsMongoId()
  billId: string;
}

export class SupportRefundDto {
  @ApiProperty()
  @IsMongoId()
  transactionId: string;

  @ApiPropertyOptional({ description: 'The whole payment when left out' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @ApiProperty()
  @Trim()
  @IsString()
  @Length(5, 300, { message: 'Say why the money is going back' })
  reason: string;
}
