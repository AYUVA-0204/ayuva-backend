/**
 * The rules of live support: when the help bot hands a chat to a person, which
 * queue the chat joins, how urgent it is, and the replies offered to whoever
 * answers. Plain pattern rules, no AI model: nothing here leaves the server.
 */

export const SUPPORT_TOPICS = [
  'vault',
  'billing',
  'booking',
  'account',
  'other',
] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

/** Why the bot stepped aside: asked for a person, or a problem it can't fix itself. */
export const HANDOFF_REASONS = ['asked', 'vault', 'billing'] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export interface Handoff {
  reason: HandoffReason;
  topic: SupportTopic;
  /** Someone may be in danger: they're told whom to call before anything else. */
  danger: boolean;
  urgent: boolean;
}

// ── Asking for a person ───────────────────────────────────────────────────

const TALK = String.raw`(?:talk|speak|chat|connect|transfer|escalate|put me through)`;
const DESK = String.raw`(?:agents?|humans?|real person|representatives?|executives?|operators?|support|helpdesk|help desk|customer care|customer service|care team)`;
const ANYONE = String.raw`(?:person|people|someone|somebody|staff|team|manager)`;

const ASKS_DESK: RegExp[] = [
  new RegExp(String.raw`\b${TALK}\b[^.?!\n]{0,30}\b${DESK}\b`, 'i'),
  new RegExp(
    String.raw`\b(?:need|want|get|give|call)\b[^.?!\n]{0,20}\b(?:agent|human|real person|representative|support (?:team|agent|person)|customer (?:care|service))\b`,
    'i',
  ),
  /\b(?:live|human) (?:agent|chat|support|person|help)\b/i,
  // "Can someone please call me back?", but not "can someone help me find a doctor".
  /\b(?:someone|somebody|anyone|anybody)\b[^.?!\n]{0,20}\b(?:call|contact|phone|help|assist) me\b(?=\W*(?:$|[.?!\n]|(?:please|now|back|out|with (?:this|it|that))\b))/i,
  /\breal (?:person|human)\b/i,
  /^\W*(?:agent|human|support|representative|operator|customer (?:care|support|service))\W*$/i,
  // Hinglish and Hindi: "kisi se baat karni hai", "agent se baat karao".
  /\b(?:kisi|agent|insaan|customer care|support)\s+se\b[^.?!\n]{0,20}\bbaat\b/i,
  /(?:एजेंट|कस्टमर केयर|सपोर्ट|किसी|इंसान)\s*से[^।?!\n]{0,20}बात/,
];
const ASKS_ANYONE = [
  new RegExp(
    String.raw`\b${TALK}\b[^.?!\n]{0,25}\b${ANYONE}\b[^.?!\n]{0,25}`,
    'i',
  ),
  /\b(?:get|give) me (?:a )?(?:person|someone|somebody)\b[^.?!\n]{0,25}/i,
  /\bneed (?:a )?(?:person|someone|somebody) to (?:talk|speak|help|call)\b[^.?!\n]{0,25}/i,
];
/** "Talk to someone at the hospital" is a booking question, not a call for support. */
const NOT_THE_DESK =
  /\b(?:doctors?|dr|specialists?|clinicians?|nurses?|therapists?|counsell?ors?|physicians?|surgeons?|dentists?|hospital|clinic|lab|family|mother|father|mom|dad|wife|husband|son|daughter)\b/i;

export function asksForPerson(text: string): boolean {
  if (ASKS_DESK.some((p) => p.test(text))) return true;
  return ASKS_ANYONE.some((p) => {
    const anyone = p.exec(text);
    return !!anyone && !NOT_THE_DESK.test(anyone[0]);
  });
}

// ── Problems the bot can't fix ────────────────────────────────────────────

const VAULT =
  /\b(?:reports?|records?|documents?|docs?|files?|pdfs?|vault|passport|upload\w*|scans?|prescriptions?|folders?|x-?rays?)\b/i;
const BILLING =
  /\b(?:bills?|billing|billed|invoices?|receipts?|payments?|paid|pay|refund\w*|charge[sd]?|overcharged?|money|paisa|paise|wallet|amount|deducted|debited|transactions?|upi|pay-?outs?|settlements?)\b/i;
const BOOKING =
  /\b(?:book\w*|appointments?|slots?|visits?|resched\w*|consult\w*|home collection|teleconsult\w*)\b/i;
const ACCOUNT =
  /\b(?:log ?in|log ?out|sign ?in|sign ?up|password|otp|account|profile|phone number|mobile number|email|verif\w*|delete my|family member)\b/i;

/** Something is broken, whatever the subject. */
const BROKEN =
  /\b(?:missing|disappear\w*|vanish\w*|lost|gone|wrong|incorrect|blank|corrupt\w*|stuck|failed|fails|failing|error|duplicate|dispute)\b/i;
const NOT_THERE =
  /\b(?:not|isn'?t|aren'?t|wasn'?t|never|nahi|nahin)\b[^.?!\n]{0,20}\b(?:show\w*|visible|open\w*|load\w*|upload\w*|work\w*|there|found|receiv\w*|arriv\w*|com(?:e|ing)|appear\w*|download\w*|mine|credited|refunded|updated|dikh\w*|khul\w*|mil\w*|aay[ai]|aa rah[ai])\b/i;
const CANNOT =
  /\b(?:can'?t|cannot|can not|couldn'?t|unable to|won'?t|doesn'?t|didn'?t|don'?t|haven'?t|hasn'?t|not able to)\b[^.?!\n]{0,25}\b(?:see|find|open|view|upload|download|load|read|get|got|show|access|receiv\w*|pay|delete|appear|work)\b/i;
const NOT_MINE =
  /\b(?:someone else'?s|somebody else'?s|another (?:person|patient)|other patient|not my|not mine|isn'?t mine|belongs to)\b/i;
const MONEY_TROUBLE =
  /\b(?:twice|two times|double|extra|overcharged?|declined|deducted|debited|kat ga(?:ya|ye|yi)|money back|want (?:a |my )?refund|where(?:'s| is) (?:my|the) (?:refund|money)|my (?:refund|money)\b[^.?!\n]{0,20}\b(?:back|yet|still))\b/i;
/** "How do I upload a report?" is the bot's job, even if they say they can't find the button. */
const HOW_TO =
  /\b(?:how (?:do|to|can|does|should)|where (?:do|can|should) i|what (?:is|are|does)|kaise|kahan)\b/i;

export function isHowTo(text: string): boolean {
  return HOW_TO.test(text);
}

/** The bot's last answer didn't solve it. */
const UNSOLVED =
  /\b(?:(?:did|does|do|is|was|has)(?:n'?t| not)|not|never)\b[^.?!\n]{0,14}\b(?:help\w*|work\w*|solv\w*|useful|fix\w*|resolv\w*|there)\b|\bstill\b[^.?!\n]{0,25}\b(?:not|no|nothing|can'?t|cannot|same|missing|wrong|problem|issue|waiting)\b|\bsame (?:problem|issue|error)\b|^\W*(?:no|nope|nahi|nothing)\W*$/i;

function trouble(text: string): 'vault' | 'billing' | null {
  const about = BILLING.test(text)
    ? 'billing'
    : VAULT.test(text)
      ? 'vault'
      : null;
  if (!about) return null;
  if (about === 'billing' && MONEY_TROUBLE.test(text)) return 'billing';
  if (HOW_TO.test(text) && !BROKEN.test(text) && !NOT_MINE.test(text))
    return null;
  return [BROKEN, NOT_THERE, CANNOT, NOT_MINE].some((p) => p.test(text))
    ? about
    : null;
}

/** The subject of a chat, from its newest message back. */
export function topicOf(texts: readonly (string | undefined)[]): SupportTopic {
  for (const t of texts) {
    if (!t) continue;
    if (BILLING.test(t)) return 'billing';
    if (VAULT.test(t)) return 'vault';
    if (BOOKING.test(t)) return 'booking';
    if (ACCOUNT.test(t)) return 'account';
  }
  return 'other';
}

// ── Urgency ───────────────────────────────────────────────────────────────

/** The app has an "Emergency ID" card and an "emergency contact": those aren't emergencies. */
const FEATURE_NAMES =
  /\bemergency\s+(?:health\s+)?(?:ids?|contacts?|cards?|info(?:rmation)?|details|qr|numbers?)\b/gi;
const DANGER =
  /\b(?:chest pain|heart attack|having a stroke|can(?:'?t|not) breathe|not breathing|breathless|unconscious|fainted|collapsed|(?:heavy|severe) bleeding|bleeding (?:heavily|badly|a lot)|suicid\w*|kill myself|overdose\w*|poison(?:ed|ing)|seizures?|anaphyla\w*|choking|ambulance|(?:road|car|bike) accident|met with an accident)\b/i;
const URGENT = /\b(?:sos|emergency|urgent|urgently|asap|jaldi|turant)\b/i;

export function dangerIn(text: string): boolean {
  return DANGER.test(text.replace(FEATURE_NAMES, ' '));
}
export function urgentIn(text: string): boolean {
  const t = text.replace(FEATURE_NAMES, ' ');
  return DANGER.test(t) || URGENT.test(t);
}

/**
 * Whether this message should go to a person. `previous` is what they wrote
 * just before, so "that didn't help" after a billing question counts as one.
 */
export function detectHandoff(text: string, previous?: string): Handoff | null {
  const problem = trouble(text);
  let reason: HandoffReason | null = asksForPerson(text) ? 'asked' : problem;
  let topic: SupportTopic = topicOf([text, previous]);
  if (!reason && previous && UNSOLVED.test(text)) {
    const before = topicOf([previous]);
    if (before === 'vault' || before === 'billing') {
      reason = before;
      topic = before;
    }
  }
  if (!reason) return null;
  return {
    reason,
    topic,
    danger: dangerIn(text),
    urgent: urgentIn(text),
  };
}

/** Whom to call in an emergency, for the sentence "call …". */
export function emergencyLine(region: string | null | undefined): string {
  if (region === 'IN') return '112, or 108 for an ambulance';
  if (region === 'GB') return '999';
  if (region === 'AE') return '998 for an ambulance, or 999 for the police';
  return 'your local emergency number';
}

/** Comes before anything else a bot says when someone may be in danger. */
export function emergencyLead(region: string | null): string {
  return `If someone is in danger, please call ${emergencyLine(region)} now.`;
}

// ── What the person is told ───────────────────────────────────────────────

/** The bot's last words when it hands over. */
export function handoffReply(h: Handoff, region: string | null): string {
  const lead = h.danger ? `${emergencyLead(region)} ` : '';
  const why =
    h.reason === 'billing'
      ? 'I can’t look into payments or bills myself'
      : h.reason === 'vault'
        ? 'I can’t fix a document in your vault myself'
        : 'You’d like to talk to a person';
  return `${lead}${why}, so this is one for our support team.`;
}

/** Added for apps that can't open a live chat themselves. */
export const WHERE_SUPPORT_IS =
  'Open Menu, then Help & Support, to reach them.';

/** The first line of a new ticket, written by AYUVA and seen by both sides. */
export function openingNote(
  h: { reason: HandoffReason; danger: boolean },
  region: string | null,
): string {
  const lead = h.danger
    ? `If someone is in danger, please call ${emergencyLine(region)} now: this chat is not an emergency service. `
    : '';
  const why =
    h.reason === 'billing'
      ? 'The assistant couldn’t settle this billing question, so our support team has it now.'
      : h.reason === 'vault'
        ? 'The assistant couldn’t fix this document problem, so our support team has it now.'
        : 'Our support team has your request now.';
  return `${lead}${why} They can read the chat above, and will reply here.`;
}

// ── Suggested replies ─────────────────────────────────────────────────────

/** Facts from the account that a suggested reply may mention. All of them real. */
export interface ReplyFacts {
  firstName: string;
  agentName: string;
  topic: SupportTopic;
  danger: boolean;
  region: string | null;
  source: 'app' | 'portal';
  /** Whether an agent has written in this chat yet. */
  greeted: boolean;
  /** The newest line is from the person, so it is AYUVA's turn. */
  theirTurn: boolean;
  documents: { label: string; unread: boolean }[];
  /** Newest online payment. */
  payment: {
    amount: string;
    to: string;
    on: string;
    state: 'paid' | 'pending' | 'failed' | 'refunded';
    refundedOn?: string;
  } | null;
  hasReceipt: boolean;
  /** The next booked visit. */
  visit: { with: string; when: string } | null;
}

export interface SuggestedReply {
  id: string;
  label: string;
  text: string;
}

/** Up to three replies that fit where the chat is now. The agent edits and sends them. */
export function suggestReplies(f: ReplyFacts): SuggestedReply[] {
  const out: SuggestedReply[] = [];
  const add = (id: string, label: string, text: string) =>
    out.push({ id, label, text });

  if (f.danger)
    add(
      'emergency',
      'Emergency number',
      `If someone is in danger, please call ${emergencyLine(f.region)} now. I'm here for anything else.`,
    );
  if (!f.greeted)
    add(
      'greet',
      'Say hello',
      `Hi ${f.firstName}, I'm ${f.agentName} from AYUVA support. I've read your chat and I'm looking into it now.`,
    );

  if (f.source === 'portal') {
    if (f.topic === 'billing')
      add(
        'portal-bill',
        'Ask for the number',
        'Which receipt or invoice is this about? Please send me its number and I will check it.',
      );
    else
      add(
        'portal-where',
        'Ask for the screen',
        'Which screen were you on, and what did it say? Please leave out patient names.',
      );
  } else if (f.topic === 'vault') {
    const stuck = f.documents.find((d) => d.unread);
    if (stuck)
      add(
        'vault-unread',
        'Unread document',
        `I can see a ${stuck.label} that we couldn't read properly. I'm reading it again now. The original file stays in your vault.`,
      );
    else if (!f.documents.length)
      add(
        'vault-none',
        'Nothing in the vault',
        "I can't see any document in your vault yet. Which hospital or lab was it from, and on what date?",
      );
    add(
      'vault-which',
      'Ask which document',
      'Which document is this about? The hospital or lab and the date will help me find it.',
    );
  } else if (f.topic === 'billing') {
    const p = f.payment;
    if (p?.state === 'refunded')
      add(
        'bill-refunded',
        'Refund status',
        `I can see a refund on your ${p.amount} payment to ${p.to}, recorded${p.refundedOn ? ` on ${p.refundedOn}` : ''}. Has it reached you?`,
      );
    else if (p)
      add(
        'bill-payment',
        'Name the payment',
        `Is this about your ${p.amount} payment to ${p.to} on ${p.on}?`,
      );
    if (f.hasReceipt)
      add(
        'bill-receipt',
        'Offer the receipt',
        'I can send your receipt to your WhatsApp as a link that works for 7 days. Shall I?',
      );
    if (!p && !f.hasReceipt)
      add(
        'bill-which',
        'Ask which bill',
        'Which bill is this about? Please send me the hospital or lab, the date and the amount.',
      );
  } else if (f.topic === 'booking') {
    if (f.visit)
      add(
        'visit-which',
        'Name the visit',
        `I can see your visit with ${f.visit.with} on ${f.visit.when}. Is that the one you mean?`,
      );
    else
      add(
        'visit-none',
        'No visit booked',
        "I can't see an upcoming visit on your account. Who did you book with, and for what day?",
      );
  } else if (f.topic === 'account') {
    add(
      'account-what',
      'Ask what happens',
      'What do you see when you try? Please don’t send me your password or any code.',
    );
  }

  if (f.greeted && !f.theirTurn)
    add(
      'more',
      'Anything else?',
      'Is there anything else I can help you with?',
    );
  else if (f.greeted)
    add(
      'checking',
      'Ask for a moment',
      'Thank you. Please give me a few minutes to check this.',
    );
  return out.slice(0, 3);
}

/** +91 ••••• •3210: enough to recognise a number, not to use it. */
export function maskPhone(phone?: string | null): string | null {
  const digits = phone?.replace(/\D/g, '') ?? '';
  if (digits.length < 6) return null;
  return `•••••• ${digits.slice(-4)}`;
}

export function maskEmail(email?: string | null): string | null {
  const [name, host] = email?.split('@') ?? [];
  if (!name || !host || /(?:\.invalid|ayuva\.internal)$/i.test(host))
    return null;
  return `${name.slice(0, 2)}•••@${host}`;
}
