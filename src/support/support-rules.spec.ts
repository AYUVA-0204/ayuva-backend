import {
  asksForPerson,
  dangerIn,
  detectHandoff,
  emergencyLine,
  handoffReply,
  maskEmail,
  maskPhone,
  suggestReplies,
  topicOf,
  urgentIn,
  WHERE_SUPPORT_IS,
  type ReplyFacts,
} from './support-rules';

describe('when the help bot hands over', () => {
  it.each([
    'I want to talk to an agent',
    'connect me to customer care',
    'Can I speak to a real person please?',
    'human support',
    'agent',
    'talk to someone',
    'can I chat with somebody from your team',
    'I need a human',
    'my father has chest pain, get me a person',
    'please get me someone',
    'I need someone to talk to',
    'can someone please call me back?',
    'somebody help me with this',
    'mujhe agent se baat karni hai',
    'kisi se baat karao',
    'मुझे किसी से बात करनी है',
  ])('asking for a person: %s', (text) => {
    expect(asksForPerson(text)).toBe(true);
    expect(detectHandoff(text)?.reason).toBe('asked');
  });

  it.each([
    'How do I talk to a doctor?',
    'can I chat with someone at the hospital',
    'I want to speak to a specialist about my knee',
    'Do you support dark mode?',
    'connect my family member',
    'can someone help me find a cardiologist',
    'get me someone at the hospital',
    'I need someone to collect my blood sample at home',
    'get me a report of my last visit',
    'How does the Emergency Health ID work?',
  ])('not asking for support: %s', (text) =>
    expect(detectHandoff(text)).toBeNull(),
  );

  it.each([
    ['My blood report is not showing', 'vault'],
    ["I can't open my prescription", 'vault'],
    ['the pdf is blank', 'vault'],
    ['this report belongs to another patient', 'vault'],
    ['upload failed again', 'vault'],
    ['report nahi dikh raha', 'vault'],
    ['I was charged twice', 'billing'],
    ['money deducted but booking not confirmed', 'billing'],
    ['Where is my refund?', 'billing'],
    ["I didn't get a receipt", 'billing'],
    ['the amount on my bill is wrong', 'billing'],
    ['payment failed but amount debited', 'billing'],
  ])('a problem it cannot fix: %s', (text, reason) => {
    expect(detectHandoff(text)).toMatchObject({ reason, topic: reason });
  });

  it.each([
    'How do I upload a report?',
    'where can I see my bills',
    'What is the Health Passport?',
    "I can't find how to upload a report",
    'How to pay with the wallet',
    'share my records with a doctor',
    'book a blood test',
  ])('stays with the bot: %s', (text) =>
    expect(detectHandoff(text)).toBeNull(),
  );

  it('"that didn’t help" after a vault or billing question goes to a person', () => {
    expect(
      detectHandoff("that didn't help", 'where do I see my bills'),
    ).toMatchObject({ reason: 'billing', topic: 'billing' });
    expect(
      detectHandoff('still not there', 'where is my report'),
    ).toMatchObject({ reason: 'vault' });
    // After anything else, the bot tries again.
    expect(
      detectHandoff("that didn't help", 'how do I change the theme'),
    ).toBeNull();
    expect(detectHandoff("that didn't help")).toBeNull();
  });

  it('knows the subject when a person is asked for', () => {
    expect(
      detectHandoff('talk to an agent', 'how do refunds work')?.topic,
    ).toBe('billing');
    expect(topicOf(['I need to change my appointment'])).toBe('booking');
    expect(topicOf(['my OTP is not coming'])).toBe('account');
    expect(topicOf(['hello'])).toBe('other');
  });

  it('sees danger and urgency, but not in the names of app features', () => {
    expect(dangerIn('my father has chest pain, talk to an agent')).toBe(true);
    expect(urgentIn('SOS I need support')).toBe(true);
    expect(dangerIn('SOS I need support')).toBe(false);
    expect(urgentIn('how does the emergency ID card work')).toBe(false);
    expect(urgentIn('add an emergency contact')).toBe(false);
    expect(dangerIn('I deleted my report by accident')).toBe(false);
    expect(detectHandoff('urgent: my report is missing')?.urgent).toBe(true);
  });

  it('tells someone in danger whom to call, by country', () => {
    const h = detectHandoff('chest pain, let me talk to an agent')!;
    expect(handoffReply(h, 'IN')).toMatch(
      /^If someone is in danger, please call 112/,
    );
    expect(handoffReply(h, 'GB')).toContain('999');
    expect(emergencyLine('AE')).toContain('998');
    expect(emergencyLine(null)).toBe('your local emergency number');
  });

  it('avoids the phrases older apps swap for a canned answer', () => {
    for (const text of [
      'talk to an agent',
      'my report is missing',
      'refund not received',
    ]) {
      const reply =
        `${handoffReply(detectHandoff(text)!, null)} ${WHERE_SUPPORT_IS}`.toLowerCase();
      for (const stale of [
        'help section',
        'contact ayuva support',
        'providers tab',
        'medications tab',
      ])
        expect(reply).not.toContain(stale);
    }
  });
});

describe('suggested replies', () => {
  const base: ReplyFacts = {
    firstName: 'Asha',
    agentName: 'Priya',
    topic: 'other',
    danger: false,
    region: 'IN',
    source: 'app',
    greeted: false,
    theirTurn: true,
    documents: [],
    payment: null,
    hasReceipt: false,
    visit: null,
  };
  const ids = (f: Partial<ReplyFacts>) =>
    suggestReplies({ ...base, ...f }).map((r) => r.id);

  it('opens with a greeting, then fits the subject', () => {
    expect(ids({ topic: 'vault' })).toEqual([
      'greet',
      'vault-none',
      'vault-which',
    ]);
    expect(
      ids({
        topic: 'vault',
        documents: [{ label: 'lab report', unread: true }],
      }),
    ).toEqual(['greet', 'vault-unread', 'vault-which']);
    expect(ids({ topic: 'booking' })).toEqual(['greet', 'visit-none']);
  });

  it('only mentions a payment or receipt that exists', () => {
    const payment = {
      amount: '₹500',
      to: 'City Hospital',
      on: '12 Dec 2026',
      state: 'paid' as const,
    };
    const text = suggestReplies({
      ...base,
      topic: 'billing',
      payment,
      hasReceipt: true,
    })
      .map((r) => r.text)
      .join(' ');
    expect(text).toContain('₹500 payment to City Hospital on 12 Dec 2026');
    expect(text).toContain('works for 7 days');
    expect(ids({ topic: 'billing' })).toEqual(['greet', 'bill-which']);
  });

  it('puts the emergency number first when someone may be in danger', () => {
    expect(ids({ danger: true })[0]).toBe('emergency');
  });

  it('never offers more than three', () => {
    expect(
      ids({
        danger: true,
        topic: 'vault',
        documents: [{ label: 'scan', unread: true }],
      }),
    ).toHaveLength(3);
  });

  it('asks partners to leave patient names out', () => {
    const r = suggestReplies({ ...base, source: 'portal' });
    expect(r.some((x) => /leave out patient names/.test(x.text))).toBe(true);
  });
});

describe('masking', () => {
  it('keeps only the end of a number and the start of an address', () => {
    expect(maskPhone('+91 98765 43210')).toBe('•••••• 3210');
    expect(maskPhone('12')).toBeNull();
    expect(maskEmail('asha.rao@example.com')).toBe('as•••@example.com');
    expect(maskEmail('x@desk.invalid')).toBeNull();
  });
});
