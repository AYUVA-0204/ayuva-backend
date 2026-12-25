/** The Knowledge Hub's four tabs. The app's links use these ids. */
export const VEDA_TOPICS = [
  'medicines',
  'conditions',
  'ayurveda',
  'decoder',
] as const;
export type VedaTopic = (typeof VEDA_TOPICS)[number];

export const TOPIC_NAME: Record<VedaTopic, string> = {
  medicines: 'Medicines A–Z',
  conditions: 'Diseases',
  ayurveda: 'Ayurveda & Herbs',
  decoder: 'Lab Decoder',
};

/** `changed`: patients still read the last verified text, and newer text is waiting. */
export const VEDA_STATUSES = ['draft', 'published', 'changed'] as const;
export type VedaStatus = (typeof VEDA_STATUSES)[number];

/** What an entry says. */
export interface VedaCopy {
  title: string;
  subtitle: string;
  /** Other words people search for. */
  also: string[];
  sections: { heading: string; body: string }[];
  caution: string;
  /** What to search for under Book Lab Tests; empty when no test fits. */
  test: string;
}

/** Only the text, in one fixed order, whatever else the source carries. */
export const copyOf = (c: VedaCopy): VedaCopy => ({
  title: c.title,
  subtitle: c.subtitle,
  also: [...c.also],
  sections: c.sections.map(({ heading, body }) => ({ heading, body })),
  caution: c.caution,
  test: c.test,
});

export function vedaStatus(
  draft: VedaCopy,
  live: VedaCopy | null | undefined,
): VedaStatus {
  if (!live) return 'draft';
  return JSON.stringify(copyOf(draft)) === JSON.stringify(copyOf(live))
    ? 'published'
    : 'changed';
}

/** "Turmeric (Haldi)" → "turmeric-haldi" */
export const slugOf = (title: string): string =>
  title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '') || 'entry';

/** What a draft still needs before patients may read it. */
export function missingFrom(copy: VedaCopy): string[] {
  return [
    !copy.subtitle && 'a one-line description',
    !copy.sections.length && 'at least one section',
    ...copy.sections.map(
      (s) =>
        (!s.heading || !s.body) && `the text of “${s.heading || 'a section'}”`,
    ),
    !copy.caution && 'a caution',
  ].filter((gap): gap is string => !!gap);
}
