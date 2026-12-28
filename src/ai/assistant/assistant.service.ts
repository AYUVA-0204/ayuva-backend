import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { ChatRequestDto } from './dto/chat-request.dto';
import { AssistantResponseScope, ChatResponseDto } from './dto/chat-response.dto';
import type { ChatSuggestedActionDto } from './dto/mobile-chat-response.dto';
import { AiInteractionLogService } from '../ai-interaction-log/ai-interaction-log.service';
import { AiService } from '../ai-interaction-log/schemas/ai-interaction-log.schema';
import { ClaudeService } from '../claude/claude.service';
import { AiSource } from '../common/ai-source.enum';
import { AI_DISCLAIMER } from '../common/ai-disclaimer.constant';
import { User, UserDocument } from '../../core/users/schemas/user.schema';
import {
  AiSurfaceConfig,
  type AiSurfaceConfigDocument,
} from '../../admin/ai-control/schemas/ai-surface-config.schema';
import {
  DEFAULT_ASSISTANT_TONE,
  DEFAULT_TONE_PRESET,
  TONE_PRESETS,
  buildAssistantSystemPrompt,
  buildSmartFallbackReply,
  hasAppHelpIntent,
  resolveSuggestedActions,
  resolveToneInstruction,
} from './app-knowledge';
import { regionOf } from '../../common/utils/region';
import {
  dangerIn,
  detectHandoff,
  emergencyLead,
  handoffReply,
  isHowTo,
  WHERE_SUPPORT_IS,
  type Handoff,
} from '../../support/support-rules';

// Purely clinical/prescriptive phrases that must always be safely redirected
// unless paired with an explicit Ayuva app-operation question.
const CLINICAL_KEYWORDS = [
  'diagnose',
  'diagnosis',
  'what disease',
  'what condition',
  'do i have',
  'am i having a',
  'what medicine',
  'what medication',
  'which drug',
  'dosage',
  'prescribe',
  'prescription for',
  'is this cancer',
  'am i dying',
  'treatment for',
  'cure for',
];

const CLINICAL_REDIRECT_REPLY =
  "I can't answer clinical questions, diagnose conditions, or recommend medicines — please consult a qualified healthcare professional. If you'd like, I can help you start Symptom Navigation to find the right specialist, or search doctors and tests in the Explore tab.";

export interface AssistantContextOptions {
  context?: string;
  contextLabel?: string;
  contextId?: string;
  tonePreset?: string;
}

export interface AssistantChatResult extends ChatResponseDto {
  suggestedActions: ChatSuggestedActionDto[];
  /** Set when this needs a person from AYUVA's support team. */
  /** `reply` is for apps that open the live chat themselves. */
  handoff?: Handoff & { reply: string };
}

export interface AgentProfileResponse {
  surfaceKey: string;
  displayName: string;
  version: string;
  model: string;
  temperature: number;
  activeTonePreset: string;
  activeToneLabel: string;
  activeToneInstruction: string;
  safetyGuards: string[];
  knowledgeTopics: string[];
  availableTones: typeof TONE_PRESETS;
}

@Injectable()
export class AssistantService {
  private cachedConfig: { value: Partial<AiSurfaceConfig> | null; expiresAt: number } = {
    value: null,
    expiresAt: 0,
  };

  constructor(
    private readonly aiInteractionLogService: AiInteractionLogService,
    private readonly claude: ClaudeService,
    @Optional()
    @InjectModel(AiSurfaceConfig.name)
    private readonly surfaceModel?: Model<AiSurfaceConfigDocument>,
    @Optional()
    @InjectModel(User.name)
    private readonly users?: Model<UserDocument>,
  ) {}

  invalidateConfigCache() {
    this.cachedConfig = { value: null, expiresAt: 0 };
  }

  private async getLiveSurfaceConfig(): Promise<Partial<AiSurfaceConfig> | null> {
    if (!this.surfaceModel) return null;
    const now = Date.now();
    if (now < this.cachedConfig.expiresAt) return this.cachedConfig.value;
    try {
      const doc = await this.surfaceModel.findOne({ surfaceKey: 'assistant' }).lean().exec();
      this.cachedConfig = { value: doc ?? null, expiresAt: now + 15_000 };
      return this.cachedConfig.value;
    } catch {
      return null;
    }
  }

  async getAgentProfile(): Promise<AgentProfileResponse> {
    const cfg = await this.getLiveSurfaceConfig();
    const presetId = cfg?.tonePreset || DEFAULT_TONE_PRESET;
    const presetObj = TONE_PRESETS.find((p) => p.id === presetId) ?? TONE_PRESETS[0];
    return {
      surfaceKey: 'assistant',
      displayName: cfg?.displayName || 'Ask AYUVA — In-App Help & Navigation Agent',
      version: cfg?.version || 'v2.2.0',
      model: cfg?.model || 'claude-sonnet',
      temperature: typeof cfg?.temperature === 'number' ? cfg.temperature : 0.25,
      activeTonePreset: presetObj.id,
      activeToneLabel: presetObj.label,
      activeToneInstruction: resolveToneInstruction(presetId, cfg?.tone),
      safetyGuards: cfg?.safetyGuards?.length
        ? cfg.safetyGuards
        : [
            'Never diagnose conditions or interpret clinical risk',
            'Never recommend medicines, treatments, or dosages',
            'Redirect purely clinical questions to a qualified clinician',
            'Answer app operations accurately for all tabs, Health Passport, and Emergency ID',
          ],
      knowledgeTopics: [
        'Emergency Health ID Card, Card Flip & Patient Intake QR (Profile & Home ID pill)',
        'Health Passport / Record Vault Custom Folders, Uploads, AI Report Insights & Sharing',
        'Explore Marketplace Search, Voice Search, Category Filters, Compare & Instant Booking',
        'Care Journey Steps, Symptom Navigation & Appointment Prep Packs',
        'Medications & Reminders, Family Profiles & Medical Wallet',
      ],
      availableTones: TONE_PRESETS,
    };
  }

  async previewTone(params: {
    sampleMessage: string;
    tone?: string;
    tonePreset?: string;
    systemPrompt?: string;
    temperature?: number;
  }) {
    const cfg = await this.getLiveSurfaceConfig();
    const presetId = params.tonePreset || cfg?.tonePreset || DEFAULT_TONE_PRESET;
    const presetObj = TONE_PRESETS.find((p) => p.id === presetId) ?? TONE_PRESETS[0];
    const activeToneInstruction = resolveToneInstruction(presetId, params.tone ?? cfg?.tone);

    const result = await this.runCompletion(
      params.sampleMessage,
      { context: 'home', tonePreset: presetId },
      {
        systemPrompt: params.systemPrompt ?? cfg?.systemPrompt,
        tone: params.tone ?? cfg?.tone,
        tonePreset: presetId,
        safetyGuards: cfg?.safetyGuards,
        temperature: params.temperature ?? cfg?.temperature,
      },
    );

    return {
      sampleMessage: params.sampleMessage,
      reply: result.reply,
      scope: result.scope,
      source: result.source,
      tonePreset: presetObj.id,
      toneLabel: presetObj.label,
      activeToneInstruction,
      suggestedActions: result.suggestedActions,
      version: cfg?.version || 'v2.2.0',
      safetyGuards: cfg?.safetyGuards ?? [],
    };
  }

  async chat(
    userId: string,
    dto: ChatRequestDto,
    ctx: AssistantContextOptions = {},
  ): Promise<AssistantChatResult> {
    const startedAt = Date.now();
    // Asking for a person, or a document or bill problem no guide to the app can fix.
    const handoff = detectHandoff(
      dto.message,
      await this.aiInteractionLogService.lastQuestion(userId),
    );
    const danger = dangerIn(dto.message);
    const region = danger ? await this.regionOf(userId) : null;
    const response = handoff
      ? this.handOver(handoff, region)
      : danger
        ? await this.emergency(dto.message, ctx, region)
        : await this.answer(dto.message, ctx);

    await this.aiInteractionLogService.record({
      userId,
      service: AiService.ASSISTANT,
      input: { message: dto.message, context: ctx.context },
      outcome: { scope: response.scope, reply: response.reply },
      latencyMs: Date.now() - startedAt,
      source: response.source,
      flagged: response.scope === AssistantResponseScope.CLINICAL_REDIRECT,
    });

    return response;
  }

  private async answer(message: string, ctx: AssistantContextOptions) {
    return this.runCompletion(
      message,
      ctx,
      (await this.getLiveSurfaceConfig()) ?? undefined,
    );
  }

  /** Whom to call depends on where they are. */
  private async regionOf(userId: string): Promise<string | null> {
    const user = await this.users
      ?.findById(userId)
      .select('country phone timezone')
      .lean()
      .exec()
      .catch(() => null);
    return user ? regionOf(user) : null;
  }

  /** Call for help first, in fixed words and never an AI model's. */
  private async emergency(
    message: string,
    ctx: AssistantContextOptions,
    region: string | null,
  ): Promise<AssistantChatResult> {
    // "How do I upload my father's heart attack reports?" still gets its answer.
    const answer =
      isHowTo(message) && hasAppHelpIntent(message)
        ? await this.answer(message, ctx)
        : null;
    return {
      scope: AssistantResponseScope.ORGANIZATIONAL,
      source: AiSource.MOCK,
      disclaimer: AI_DISCLAIMER,
      ...answer,
      reply: `${emergencyLead(region)} ${answer?.reply ?? 'I’m a guide to this app, so I can’t help in an emergency myself.'}`,
      suggestedActions: [
        {
          id: 'open_sos',
          label: 'Open Emergency SOS',
          icon: 'sos',
          route: '/sos',
          consequential: false,
        },
        ...(answer?.suggestedActions ?? []),
      ],
    };
  }

  /** The reply stands on its own for apps that can't open a live chat yet. */
  private handOver(
    handoff: Handoff,
    region: string | null,
  ): AssistantChatResult {
    const words = handoffReply(handoff, region);
    return {
      reply: `${words} ${WHERE_SUPPORT_IS}`,
      scope: AssistantResponseScope.ORGANIZATIONAL,
      source: AiSource.MOCK,
      disclaimer: AI_DISCLAIMER,
      suggestedActions: [
        {
          id: 'open_support',
          label: 'Open Help & Support',
          icon: 'support-agent',
          route: '/support',
          consequential: false,
        },
      ],
      handoff: { ...handoff, reply: words },
    };
  }

  private async runCompletion(
    rawMessage: string,
    ctx: AssistantContextOptions,
    cfg?: Partial<AiSurfaceConfig>,
  ): Promise<AssistantChatResult> {
    const text = rawMessage.toLowerCase();
    const hasClinicalKeyword = CLINICAL_KEYWORDS.some((k) => text.includes(k));
    const hasAppIntent = hasAppHelpIntent(rawMessage);
    const pureClinical = hasClinicalKeyword && !hasAppIntent;

    let response: AssistantChatResult;
    if (pureClinical) {
      response = {
        reply: CLINICAL_REDIRECT_REPLY,
        scope: AssistantResponseScope.CLINICAL_REDIRECT,
        source: AiSource.MOCK,
        disclaimer: AI_DISCLAIMER,
        suggestedActions: [
          {
            id: 'nav_symptoms',
            label: 'Start Symptom Navigation',
            icon: 'assistant',
            route: '/symptoms',
            consequential: false,
          },
          {
            id: 'nav_explore',
            label: 'Browse Doctors in Explore',
            icon: 'search',
            route: '/(tabs)/explore',
            consequential: false,
          },
        ],
      };
      return response;
    }

    const smartFallback = buildSmartFallbackReply(rawMessage, ctx.context);
    response = {
      reply: smartFallback.reply,
      scope: AssistantResponseScope.ORGANIZATIONAL,
      source: AiSource.MOCK,
      disclaimer: AI_DISCLAIMER,
      suggestedActions: smartFallback.suggestedActions,
    };

    if (this.claude.isEnabled() && cfg?.isActive !== false) {
      const systemPrompt = buildAssistantSystemPrompt({
        basePrompt: cfg?.systemPrompt,
        tone: cfg?.tone ?? DEFAULT_ASSISTANT_TONE,
        tonePreset: ctx.tonePreset || cfg?.tonePreset || DEFAULT_TONE_PRESET,
        safetyGuards: cfg?.safetyGuards,
        context: ctx.context,
        contextLabel: ctx.contextLabel,
        contextId: ctx.contextId,
      });

      const ai = await this.claude.completeJson<{ scope?: string; reply?: string }>({
        system: systemPrompt,
        user: rawMessage,
        maxTokens: 450,
        temperature: typeof cfg?.temperature === 'number' ? cfg.temperature : 0.25,
      });

      if (ai?.scope === 'clinical' && !hasAppIntent) {
        response = {
          reply: CLINICAL_REDIRECT_REPLY,
          scope: AssistantResponseScope.CLINICAL_REDIRECT,
          source: AiSource.REAL,
          disclaimer: AI_DISCLAIMER,
          suggestedActions: [
            {
              id: 'nav_symptoms',
              label: 'Start Symptom Navigation',
              icon: 'assistant',
              route: '/symptoms',
              consequential: false,
            },
            {
              id: 'nav_explore',
              label: 'Browse Doctors in Explore',
              icon: 'search',
              route: '/(tabs)/explore',
              consequential: false,
            },
          ],
        };
      } else if (ai?.reply?.trim()) {
        response = {
          reply: ai.reply.trim(),
          scope: AssistantResponseScope.ORGANIZATIONAL,
          source: AiSource.REAL,
          disclaimer: AI_DISCLAIMER,
          suggestedActions: resolveSuggestedActions(rawMessage, ctx.context),
        };
      }
    }

    return response;
  }
}
