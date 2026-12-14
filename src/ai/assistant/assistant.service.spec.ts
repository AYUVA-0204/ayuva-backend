import { AssistantService } from './assistant.service';
import { AssistantResponseScope } from './dto/chat-response.dto';

describe('AssistantService', () => {
  const mockLogService = { record: jest.fn().mockResolvedValue(undefined) } as any;
  const mockClaudeDisabled = {
    isEnabled: () => false,
    completeJson: jest.fn(),
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('answers mixed symptom + Health Passport & Emergency ID question cleanly', async () => {
    const svc = new AssistantService(mockLogService, mockClaudeDisabled);
    const res = await svc.chat(
      'user_1',
      { message: 'I have headache and I am not understanding the health passport and how the id works' },
      { context: 'home' },
    );

    expect(res.scope).toBe(AssistantResponseScope.ORGANIZATIONAL);
    expect(res.reply).toContain('Records tab');
    expect(res.reply).toContain('Emergency Health ID');
    expect(res.reply).not.toContain('Providers tab');
    expect(res.suggestedActions.some((a) => a.route === '/(tabs)/profile')).toBe(true);
    expect(res.suggestedActions.some((a) => a.route === '/(tabs)/records')).toBe(true);
  });

  it('explains Emergency Health ID when asked directly', async () => {
    const svc = new AssistantService(mockLogService, mockClaudeDisabled);
    const res = await svc.chat(
      'user_1',
      { message: 'So I am confused how the emergency id works can you explain' },
      { context: 'home' },
    );

    expect(res.scope).toBe(AssistantResponseScope.ORGANIZATIONAL);
    expect(res.reply).toContain('Patient Intake QR');
    expect(res.reply).toContain('Profile tab');
    expect(res.suggestedActions.some((a) => a.route === '/(tabs)/profile')).toBe(true);
  });

  it('redirects purely clinical / medication questions safely', async () => {
    const svc = new AssistantService(mockLogService, mockClaudeDisabled);
    const res = await svc.chat('user_1', { message: 'what medicine and dosage should i take for fever' });

    expect(res.scope).toBe(AssistantResponseScope.CLINICAL_REDIRECT);
    expect(res.reply).toContain('qualified healthcare professional');
    expect(res.reply).not.toContain('Providers tab');
  });

  it('returns live tone profile and previews tone for Admin Tone Check', async () => {
    const svc = new AssistantService(mockLogService, mockClaudeDisabled);
    const profile = await svc.getAgentProfile();
    expect(profile.activeTonePreset).toBe('warm_concise');
    expect(profile.availableTones.length).toBeGreaterThanOrEqual(4);
    expect(profile.knowledgeTopics.length).toBeGreaterThan(0);

    const preview = await svc.previewTone({
      sampleMessage: 'How does the Emergency Health ID work?',
      tonePreset: 'detailed_guide',
    });
    expect(preview.tonePreset).toBe('detailed_guide');
    expect(preview.reply).toContain('Profile tab');
  });
});
