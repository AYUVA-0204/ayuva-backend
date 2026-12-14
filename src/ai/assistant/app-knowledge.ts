import type { ChatSuggestedActionDto } from './dto/mobile-chat-response.dto';

export interface TonePresetOption {
  id: string;
  label: string;
  description: string;
  instruction: string;
}

export const TONE_PRESETS: TonePresetOption[] = [
  {
    id: 'warm_concise',
    label: 'Warm & Concise',
    description: 'Friendly, reassuring concierge style in plain everyday English (2–4 crisp sentences).',
    instruction:
      'Use a warm, reassuring, calm concierge tone in plain everyday English. Keep explanations concise (2–4 short sentences or crisp steps), avoid robotic jargon, and never sound dismissive.',
  },
  {
    id: 'detailed_guide',
    label: 'Detailed Step-by-Step',
    description: 'Structured numbered walkthroughs explaining exact screens, buttons, and options.',
    instruction:
      'Use a patient, structured educator tone with clear numbered steps naming the exact tabs, buttons, and screens inside Ayuva so first-time users can follow along effortlessly.',
  },
  {
    id: 'simple_calm',
    label: 'Simple & Calm',
    description: 'Extra-gentle, jargon-free sentences ideal for anxious patients or elderly users.',
    instruction:
      'Use extra-gentle, calming, jargon-free sentences with short words and reassuring phrasing. Avoid technical terms whenever a simpler everyday phrase works.',
  },
  {
    id: 'formal_clinical_concise',
    label: 'Professional & Direct',
    description: 'Crisp, neutral, structured guidance focused on fast navigation.',
    instruction:
      'Use a polite, neutral, matter-of-fact professional tone focused strictly on direct navigation steps and factual feature boundaries.',
  },
];

export const DEFAULT_TONE_PRESET = 'warm_concise';
export const DEFAULT_ASSISTANT_TONE = TONE_PRESETS[0].instruction;

/**
 * Complete feature & navigation map of the Ayuva mobile APK.
 * Kept as a single source of truth for both Claude's system prompt and
 * deterministic/offline fallback responses.
 */
export const APP_KNOWLEDGE_GUIDE = `
COMPLETE AYUVA MOBILE APK GUIDE (USE EXACT NAMES — NEVER SAY "Providers tab" OR "Medications tab"):

1. Bottom Navigation Tabs (5 main tabs):
   - Home tab: Dashboard with Health Concerns shortcuts, Popular Lab Packages, Top Specialists Near You, active Care Journey card, Your Care at a Glance (Tests & Scans, Medications, Care Journey), top-left Side Menu (≡), Notifications bell, Ask AYUVA bar/button, and a gold "ID" pill in the top-right header that opens Profile & your Emergency Health ID Card.
   - Explore tab (Marketplace): Search doctors, lab tests, full body checkups, MRI/scans, and home care packages. Includes a search bar, voice search microphone button, category filter chips (All, Doctors, Lab Tests, Full Checkups, MRI & Scans, Home Care), Sort & Filter options (Nearest, Price Low/High, Highest Rated), and an Instant Booking sheet to pick Patient, Date, Time Slot, and book directly. You can also compare up to 3 providers/hospitals side-by-side (/compare).
   - Records tab (Health Passport / Record Vault):
     • Custom Folders (computer-style organization): Tap "+ New Folder" to create folders with a custom name and color; tap "···" on any folder to Rename, Recolor, or Delete it; tap a folder tile to view only its records; tap "Move" on any record card to move it into a folder or back to All Records.
     • Upload & View Records: Upload PDFs or images (lab reports, prescriptions, scans, discharge summaries, insurance, vaccination records).
     • AI Report Insights: Open any uploaded record to read a plain-language explanation of sections and biomarkers plus questions for your doctor (informational only; original document always stays visible).
     • Sharing & Consent: Choose the exact organisation, records/summary, purpose, and duration to share explicitly; revoke access anytime from Sharing.
   - Journey tab (Care Journey): Personalized step-by-step care roadmap generated after Symptom Navigation, with next steps, checkboxes to mark milestones done, and Appointment Prep Packs (reports, meds, summaries, questions to bring).
   - Profile tab:
     • Ayuva Emergency Health ID Card & Patient Intake QR: Your digital emerald-and-gold card displaying your Name, Ayuva ID (AYV · XXXX · YYYY), Blood Group, Allergies count, and Conditions count. Tap anywhere on the card to FLIP it for In Case of Emergency (ICE) contact, Primary Record ID, Clinician Hotline, and Authorized Signature. Tap the QR code on the front or back to open the enlarged Patient Intake QR modal — clinic or hospital receptionists scan this QR to register you instantly with pre-filled basic details (includes Refresh QR and Edit Health Info buttons).
     • Family Profiles: Add or switch between linked family members.
     • Medical Wallet: Ring-fenced healthcare reserve balance and transaction history.
     • Health Info (/profile/edit), Medications & Reminders (/meds — reached via Profile, Home Medications card, or Side Menu), Connected Providers, Help & Support, Medical Disclaimer, and Light/Dark Theme toggle.

2. Symptom Navigation & Ask AYUVA AI:
   - Symptom Navigation: Describe what you need by text or voice (editable before sending) to find matched specialists, labs, or tests and start a Care Journey.
   - Voice Input: Available on Explore's search bar mic button (filters doctors/tests as you speak), the Ask AYUVA bar mic, Ask AYUVA Chat composer mic, and Symptom Navigation.
   - Safety Boundaries: AYUVA never diagnoses conditions, names diseases as a diagnosis, prescribes medicines/dosages, or gives emergency medical directives. If someone asks both a clinical/symptom question AND an app-help question, briefly state the clinician disclaimer/symptom-nav option AND still clearly answer how the Ayuva app feature works.
`.trim();

export function resolveToneInstruction(tonePreset?: string, customTone?: string): string {
  const trimmedCustom = customTone?.trim();
  const preset = TONE_PRESETS.find((p) => p.id === tonePreset);
  if (trimmedCustom && preset) {
    return `${preset.instruction} ${trimmedCustom}`;
  }
  return trimmedCustom || preset?.instruction || DEFAULT_ASSISTANT_TONE;
}

export function buildAssistantSystemPrompt(opts: {
  basePrompt?: string;
  tone?: string;
  tonePreset?: string;
  safetyGuards?: string[];
  context?: string;
  contextLabel?: string;
  contextId?: string;
}): string {
  const toneInstruction = resolveToneInstruction(opts.tonePreset, opts.tone);
  const guards = (opts.safetyGuards?.length ? opts.safetyGuards : [
    'Never diagnose, name medical conditions, interpret clinical risk, or recommend medicines/dosages.',
    'Always advise consulting a qualified healthcare professional for medical advice, diagnosis, or treatment.',
  ])
    .map((g) => `- ${g}`)
    .join('\n');

  const surfaceContext = opts.context
    ? `CURRENT USER SCREEN CONTEXT: surface="${opts.context}"${opts.contextLabel ? ` (${opts.contextLabel})` : ''}${opts.contextId ? ` id=${opts.contextId}` : ''}. Tailor your steps to where they currently are.`
    : '';

  const intro = opts.basePrompt?.trim()
    || 'You are Ask AYUVA, the in-app healthcare organizer and navigation assistant inside the Ayuva mobile APK.';

  return `${intro}

TONE & VOICE DIRECTIVE:
${toneInstruction}

SAFETY GUARDRAILS (MANDATORY):
${guards}

MIXED CLINICAL + APP QUESTION RULE:
If the user mentions a symptom or medical issue AND asks how an Ayuva feature works (for example: "I have a headache and don't understand the Health Passport or Emergency ID"), DO NOT ignore the app question! Set scope to "organizational", include a brief reassuring 1-sentence note that you cannot assess symptoms medically and they should consult a clinician (or browse doctors in Explore / Symptom Navigation), AND clearly answer how the requested Ayuva app features work.
Only set scope to "clinical" (with empty reply) if the user is purely asking for a medical diagnosis, treatment, or medicine/dosage advice with no app-help question.

${surfaceContext}

${APP_KNOWLEDGE_GUIDE}

Respond in the user's language in 2 to 5 crisp, helpful sentences (or short numbered steps if explaining a feature).
JSON shape ONLY: {"scope":"organizational"|"clinical","reply":"<text; empty if scope is clinical>"}`;
}

type FeatureMatchRule = {
  key: string;
  pattern: RegExp;
  reply: string;
  actions: ChatSuggestedActionDto[];
};

const FEATURE_RULES: FeatureMatchRule[] = [
  {
    key: 'emergency_id',
    pattern: /\b(emergency\s*(health\s*)?id|health\s*id|(?:the|my|this)\s+id\b|qr(\s*code)?|intake\s*qr|flip\s*card|id\s*card)\b/i,
    reply:
      'Your Ayuva Emergency Health ID lives on the Profile tab (or tap the gold "ID" button at the top-right of Home). It shows your Ayuva ID, Blood Group, Allergies, and Conditions — tap the card to flip it for your Emergency (ICE) contact and signature, or tap the QR code to enlarge your Patient Intake QR so hospital receptionists can register you instantly.',
    actions: [
      {
        id: 'open_profile_id',
        label: 'Open Profile & Emergency ID',
        icon: 'badge',
        route: '/(tabs)/profile',
        consequential: false,
      },
      {
        id: 'edit_health_info',
        label: 'Edit Blood Group & Emergency Info',
        icon: 'edit',
        route: '/profile/edit',
        consequential: false,
      },
    ],
  },
  {
    key: 'health_passport',
    pattern: /\b(health\s*passport|record\s*vault|records?|folder|folders|upload|pdf|discharge|share|sharing|consent)\b/i,
    reply:
      'Your Health Passport (Record Vault) is in the Records tab. Tap "+ New Folder" to create and color-code custom folders, tap "···" on a folder to rename or manage it, use "Move" on any record to organize files, open any report for plain-language AI Report Insights, or manage explicit time-limited Sharing & Consent.',
    actions: [
      {
        id: 'open_records_vault',
        label: 'Open Health Passport (Records)',
        icon: 'folder-open',
        route: '/(tabs)/records',
        consequential: false,
      },
      {
        id: 'manage_sharing',
        label: 'Manage Sharing & Consent',
        icon: 'lock-open',
        route: '/sharing',
        consequential: false,
      },
    ],
  },
  {
    key: 'voice_search',
    pattern: /\b(voice|mic|microphone|dictat|speak)\b/i,
    reply:
      'You can search by voice using the microphone icon inside the Explore tab search bar, on the Home search bar, in Symptom Navigation, or directly inside Ask AYUVA chat. Speak what you need (like a specialty or lab test) — it transcribes into text for you to review first.',
    actions: [
      {
        id: 'open_explore_voice',
        label: 'Open Explore Marketplace',
        icon: 'search',
        route: '/(tabs)/explore',
        consequential: false,
      },
    ],
  },
  {
    key: 'explore_booking',
    pattern: /\b(book|appointment|doctor|specialist|lab|test|checkup|mri|scan|explore|marketplace|hospital|compare|slot)\b/i,
    reply:
      'Open the Explore tab to browse doctors, lab tests, full checkups, and scans using search, voice mic, or category filters (Doctors, Lab Tests, Full Checkups, MRI & Scans, Home Care). Tap any option to pick your patient profile and time slot, or open Compare to check options side by side.',
    actions: [
      {
        id: 'open_explore',
        label: 'Explore Doctors & Tests',
        icon: 'search',
        route: '/(tabs)/explore',
        consequential: false,
      },
      {
        id: 'open_appointments',
        label: 'View My Appointments',
        icon: 'event',
        route: '/appointments',
        consequential: false,
      },
    ],
  },
  {
    key: 'medications',
    pattern: /\b(reminder|refill|schedule|dose\s*track)\b|\b(meds|medications?)\s+(tab|screen|reminder|list|schedule)/i,
    reply:
      'You can manage your medication schedules and reminders from the Medications screen — open it from the "Medications" card on Home, or from Profile and the Side Menu.',
    actions: [
      {
        id: 'open_meds',
        label: 'Open Medications & Reminders',
        icon: 'medication',
        route: '/meds',
        consequential: false,
      },
    ],
  },
  {
    key: 'journey_symptoms',
    pattern: /\b(journey|symptom|navigation|prep\s*pack|care\s*plan|triage)\b/i,
    reply:
      'The Journey tab tracks your step-by-step healthcare roadmap and appointment Prep Packs. To start a new care plan or find the right specialist for what you feel, open Symptom Navigation.',
    actions: [
      {
        id: 'open_journey',
        label: 'Open Care Journey',
        icon: 'route',
        route: '/(tabs)/journey',
        consequential: false,
      },
      {
        id: 'open_symptoms',
        label: 'Start Symptom Navigation',
        icon: 'assistant',
        route: '/symptoms',
        consequential: false,
      },
    ],
  },
  {
    key: 'wallet_family',
    pattern: /\b(wallet|balance|payment|transaction|family|member|dark\s*mode|theme|tone)\b/i,
    reply:
      'On the Profile tab you can add Family Profiles, check your Medical Wallet balance & transactions, edit Emergency Contacts, manage Connected Providers, or switch Dark/Light theme. You can also check Ask AYUVA’s tone pill right under the header in this chat.',
    actions: [
      {
        id: 'open_profile',
        label: 'Open Profile',
        icon: 'person',
        route: '/(tabs)/profile',
        consequential: false,
      },
      {
        id: 'open_transactions',
        label: 'View Wallet Transactions',
        icon: 'account-balance-wallet',
        route: '/transactions',
        consequential: false,
      },
    ],
  },
];

const SYMPTOM_MENTION_PATTERN =
  /\b(headache|fever|pain|ache|cough|cold|dizzy|nausea|rash|vomit|chest|breath|infection|swelling|fatigue)\b/i;

export function hasAppHelpIntent(text: string): boolean {
  const nonMedMatched = FEATURE_RULES.some(
    (rule) => rule.key !== 'medications' && rule.pattern.test(text),
  );
  if (nonMedMatched) return true;
  if (
    FEATURE_RULES.some((rule) => rule.key === 'medications' && rule.pattern.test(text)) &&
    /\b(reminder|schedule|refill|track|add|set|tab|screen|app|apk|where|how\s+does)\b/i.test(text)
  ) {
    return true;
  }
  return /\b(app|apk|how\s+.*works?|tab|where\s+is|explain|guide|help)\b/i.test(text);
}

export function resolveSuggestedActions(text: string, context?: string): ChatSuggestedActionDto[] {
  const matched = FEATURE_RULES.filter((r) => r.pattern.test(text));
  const seen = new Set<string>();
  const actions: ChatSuggestedActionDto[] = [];

  for (const m of matched) {
    for (const act of m.actions) {
      if (!seen.has(act.id)) {
        seen.add(act.id);
        actions.push(act);
      }
    }
    if (actions.length >= 3) break;
  }

  if (actions.length === 0) {
    if (context === 'records') {
      actions.push(FEATURE_RULES[1].actions[0]);
    } else if (context === 'journey') {
      actions.push(FEATURE_RULES[5].actions[0]);
    } else {
      actions.push(FEATURE_RULES[3].actions[0], FEATURE_RULES[0].actions[0]);
    }
  }

  return actions.slice(0, 3);
}

export function buildSmartFallbackReply(text: string, context?: string): {
  reply: string;
  suggestedActions: ChatSuggestedActionDto[];
} {
  const matched = FEATURE_RULES.filter((r) => r.pattern.test(text));
  const mentionsSymptom = SYMPTOM_MENTION_PATTERN.test(text);
  const actions = resolveSuggestedActions(text, context);

  if (matched.length > 0) {
    const parts: string[] = [];
    if (mentionsSymptom) {
      parts.push(
        "I can't evaluate symptoms or offer medical advice — please consult a qualified healthcare professional (you can browse doctors on the Explore tab or use Symptom Navigation).",
      );
      if (!actions.some((a) => a.route === '/symptoms')) {
        actions.push({
          id: 'open_symptoms_mixed',
          label: 'Find Care via Symptom Navigation',
          icon: 'assistant',
          route: '/symptoms',
          consequential: false,
        });
      }
    }
    // Include up to 2 matched feature guides so mixed questions ("Health Passport AND ID") both get answered cleanly.
    for (const m of matched.slice(0, 2)) {
      parts.push(m.reply);
    }
    return {
      reply: parts.join('\n\n'),
      suggestedActions: actions.slice(0, 3),
    };
  }

  return {
    reply:
      'I can guide you through everything in the Ayuva app: booking doctors & lab tests in Explore, organizing folders & sharing reports in your Health Passport (Records), viewing or scanning your Emergency Health ID on Profile, managing Medications, and tracking your Care Journey. Which part would you like help with?',
    suggestedActions: [
      FEATURE_RULES[0].actions[0],
      FEATURE_RULES[1].actions[0],
      FEATURE_RULES[3].actions[0],
    ],
  };
}
