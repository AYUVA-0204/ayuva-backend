import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  HANDOFF_REASONS,
  SUPPORT_TOPICS,
  type HandoffReason,
  type SupportTopic,
} from '../../../support/support-rules';

export class ChatMessageDto {
  @ApiProperty({ example: 'msg_1a2b3c' })
  id: string;

  @ApiProperty({ example: 'assistant' })
  role: 'user' | 'assistant';

  @ApiProperty({ example: 'You can book a specialist from the Providers tab.' })
  text: string;

  @ApiProperty({ example: '2026-08-27T10:00:00.000Z' })
  createdAt: string;
}

export class ChatSuggestedActionDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ description: 'MaterialIcons glyph name' })
  icon: string;

  @ApiProperty()
  route: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string' } })
  params?: Record<string, string>;

  @ApiProperty({ description: 'True if the action must be confirmed before executing' })
  consequential: boolean;
}

/** Set when the question needs a person: the app then opens a live support chat. */
export class ChatHandoffDto {
  @ApiProperty({
    description:
      'The assistant’s last words, when the app opens the chat itself',
  })
  reply: string;

  @ApiProperty({ enum: HANDOFF_REASONS })
  reason: HandoffReason;

  @ApiProperty({ enum: SUPPORT_TOPICS })
  topic: SupportTopic;

  @ApiProperty({ description: 'Someone may be in danger: show whom to call' })
  danger: boolean;

  @ApiProperty()
  urgent: boolean;
}

/** POST /ai/chat — shape the mobile app expects back (services/api/chat.ts ChatReply). */
export class MobileChatResponseDto {
  @ApiProperty({ type: ChatMessageDto })
  message: ChatMessageDto;

  @ApiProperty({ type: [ChatSuggestedActionDto] })
  suggestedActions: ChatSuggestedActionDto[];

  @ApiPropertyOptional({ type: ChatHandoffDto })
  handoff?: ChatHandoffDto;
}
