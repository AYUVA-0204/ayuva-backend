import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ConsentGuard } from '../../auth/guards/consent.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AssistantService } from './assistant.service';
import { ChatRequestDto } from './dto/chat-request.dto';
import { MobileChatRequestDto } from './dto/mobile-chat-request.dto';
import { ChatResponseDto } from './dto/chat-response.dto';
import { MobileChatResponseDto } from './dto/mobile-chat-response.dto';

@ApiTags('AI - Conversational Assistant')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, ConsentGuard)
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistantService: AssistantService) {}

  @Get('profile')
  @ApiOperation({
    summary: 'Inspect current Ask AYUVA agent tone, version, guardrails, and app knowledge scope',
  })
  getProfile() {
    return this.assistantService.getAgentProfile();
  }

  @Post('chat')
  @ApiOperation({
    summary:
      'Natural-language query scoped to app help & navigation topics (FR-6.1)',
  })
  @ApiCreatedResponse({ type: ChatResponseDto })
  async chat(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChatRequestDto,
  ): Promise<ChatResponseDto> {
    const { reply, scope, source, disclaimer } = await this.assistantService.chat(user.sub, dto);
    return { reply, scope, source, disclaimer };
  }
}

/**
 * Mobile controller — POST /ai/chat & GET /ai/assistant-profile.
 */
@ApiTags('AI - Conversational Assistant (Mobile)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, ConsentGuard)
@Controller('ai')
export class MobileAiController {
  constructor(private readonly assistantService: AssistantService) {}

  @Get('assistant-profile')
  @ApiOperation({
    summary: 'Inspect current Ask AYUVA tone preset, instruction, guardrails & knowledge scope',
  })
  getProfile() {
    return this.assistantService.getAgentProfile();
  }

  @Post('chat')
  @ApiOperation({
    summary: 'Mobile chat endpoint with screen context, tone support & suggested deep links',
  })
  @ApiCreatedResponse({ type: MobileChatResponseDto })
  async chat(
    @CurrentUser() user: JwtPayload,
    @Body() dto: MobileChatRequestDto,
  ): Promise<MobileChatResponseDto> {
    const result = await this.assistantService.chat(
      user.sub,
      { message: dto.text },
      {
        context: dto.context,
        contextLabel: dto.contextLabel,
        contextId: dto.contextId,
        tonePreset: dto.tonePreset,
      },
    );
    return {
      message: {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        text: result.reply,
        createdAt: new Date().toISOString(),
      },
      suggestedActions: result.suggestedActions,
      ...(result.handoff && { handoff: result.handoff }),
    };
  }
}
