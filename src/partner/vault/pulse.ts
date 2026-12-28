import {
  EPMC,
  getJson,
  mapResult,
  stripTags,
  type EpmcResult,
  type ResearchHit,
} from './research';

/**
 * The three cards under AYUVA Research: the newest guideline (else trial) in a
 * major journal, the MHRA's newest drug safety update, and a recent Cochrane
 * review to read in a couple of minutes. Titles, dates and text are the
 * sources' own, with a link to each; AYUVA adds no medical content and no
 * opinion. The same three are shown to every doctor.
 */
export interface MedicalPulse {
  latest: {
    kind: 'guideline' | 'trial';
    date: string;
    hit: ResearchHit;
  } | null;
  alert: { title: string; summary: string; date: string; url: string } | null;
  read: {
    date: string;
    hit: ResearchHit;
    sections: { heading: string; text: string }[];
    minutes: number;
  } | null;
}

/** A Europe PMC "core" result with its dates. */
type DatedResult = EpmcResult & { firstPublicationDate?: string };

const GOVUK = 'https://www.gov.uk';
const TIMEOUT_MS = 15_000;
const DAY = 86_400_000;
/** Everything answered: good for the morning or the afternoon. */
const FRESH_MS = 6 * 3_600_000;
/** Something was missing: ask again soon, keeping what the last answer had. */
const RETRY_MS = 10 * 60_000;
const WORDS_PER_MINUTE = 200;

const journals = (names: string[]) =>
  `(${names.map((n) => `JOURNAL:"${n}"`).join(' OR ')})`;
const GENERAL = ['N Engl J Med', 'Lancet', 'JAMA', 'Ann Intern Med'];
const GUIDELINE_JOURNALS = [
  ...GENERAL,
  'BMJ',
  'Circulation',
  'J Am Coll Cardiol',
  'Eur Heart J',
  'Hypertension',
  'Stroke',
  'Chest',
  'Thorax',
  'Eur Respir J',
  'Crit Care Med',
  'Intensive Care Med',
  'Indian J Crit Care Med',
  'Clin Infect Dis',
  'Diabetes Care',
  'Kidney Int',
  'Gut',
  'Hepatology',
  'MMWR Recomm Rep',
  'Indian J Med Res',
  'Indian Heart J',
  'Indian Pediatr',
  'J Assoc Physicians India',
  'Natl Med J India',
];

const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);
/** Journals print dates ahead (next month's issue), so the range ends today. */
const lastDays = (n: number, now: number) =>
  `FIRST_PDATE:[${isoDay(now - n * DAY)} TO ${isoDay(now)}]`;
const NOT_NEWS =
  'NOT PUB_TYPE:"published erratum" NOT PUB_TYPE:"comment" NOT PUB_TYPE:"letter"';

async function newest(
  query: string,
  size: number,
  fetchImpl: typeof fetch,
): Promise<DatedResult[]> {
  const params = new URLSearchParams({
    query,
    format: 'json',
    resultType: 'core',
    pageSize: String(size),
    sort: 'FIRST_PDATE_D desc',
  });
  const body = await getJson<{ resultList?: { result?: DatedResult[] } }>(
    fetchImpl,
    `${EPMC}?${params.toString()}`,
    TIMEOUT_MS,
  );
  return (body.resultList?.result ?? []).filter((r) => r.title);
}

async function latest(
  now: number,
  fetchImpl: typeof fetch,
): Promise<MedicalPulse['latest']> {
  const [guideline] = await newest(
    `(PUB_TYPE:"practice guideline" OR PUB_TYPE:"guideline") AND HAS_ABSTRACT:y AND ${journals(GUIDELINE_JOURNALS)} AND ${lastDays(120, now)} ${NOT_NEWS}`,
    1,
    fetchImpl,
  );
  const [trial] = guideline
    ? []
    : await newest(
        `PUB_TYPE:"randomized controlled trial" AND HAS_ABSTRACT:y AND ${journals(GENERAL)} AND ${lastDays(60, now)} ${NOT_NEWS}`,
        1,
        fetchImpl,
      );
  const found = guideline ?? trial;
  return found
    ? {
        kind: guideline ? 'guideline' : 'trial',
        date: found.firstPublicationDate ?? '',
        hit: mapResult(found),
      }
    : null;
}

async function safetyAlert(
  fetchImpl: typeof fetch,
): Promise<MedicalPulse['alert']> {
  const params = new URLSearchParams({
    filter_format: 'drug_safety_update',
    order: '-public_timestamp',
    count: '1',
    fields: 'title,link,public_timestamp,description',
  });
  const body = await getJson<{
    results?: {
      title?: string;
      link?: string;
      public_timestamp?: string;
      description?: string;
    }[];
  }>(fetchImpl, `${GOVUK}/api/search.json?${params.toString()}`, TIMEOUT_MS);
  const r = body.results?.[0];
  // Only a page on GOV.UK itself: the link is opened from the portal.
  if (!r?.title || !r.link?.startsWith('/') || r.link.startsWith('//'))
    return null;
  return {
    title: stripTags(r.title),
    summary: stripTags(r.description ?? ''),
    date: (r.public_timestamp ?? '').slice(0, 10),
    url: `${GOVUK}${r.link}`,
  };
}

const READ_SECTION =
  /^(rationale|background|objectives?|included studies|authors.? conclusions?)$/i;

/** The parts of a Cochrane abstract that say why, what was asked, on whom, and what the authors conclude. */
export function quickSections(abstractHtml: string) {
  const parts = abstractHtml.split(/<h\d>(.*?)<\/h\d>/i);
  const sections: { heading: string; text: string }[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const heading = stripTags(parts[i]).replace(/:$/, '');
    const text = stripTags(parts[i + 1] ?? '');
    if (READ_SECTION.test(heading) && text) sections.push({ heading, text });
  }
  return sections;
}

async function dailyRead(
  now: number,
  fetchImpl: typeof fetch,
): Promise<MedicalPulse['read']> {
  const reviews = await newest(
    `JOURNAL:"Cochrane Database Syst Rev" AND HAS_ABSTRACT:y AND ${lastDays(60, now)} ${NOT_NEWS}`,
    25,
    fetchImpl,
  );
  // Protocols of reviews still to be done have no conclusions: nothing to read yet.
  const ready = reviews
    .map((r) => ({ r, sections: quickSections(r.abstractText ?? '') }))
    .filter((x) => x.sections.some((s) => /conclusion/i.test(s.heading)));
  if (!ready.length) return null;
  // Another one each day, among the recent ones.
  const { r, sections } = ready[Math.floor(now / DAY) % ready.length];
  const words = sections.reduce((n, s) => n + s.text.split(/\s+/).length, 0);
  return {
    date: r.firstPublicationDate ?? '',
    hit: mapResult(r),
    sections,
    minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE)),
  };
}

let held: { until: number; value: MedicalPulse } | null = null;
let loading: Promise<MedicalPulse> | null = null;

/** For tests. */
export function forgetPulse() {
  held = null;
  loading = null;
}

/**
 * The cards, from memory for six hours. A source that doesn't answer leaves its
 * card as it was last time (or empty), never the whole strip.
 */
export async function medicalPulse(
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<MedicalPulse> {
  if (held && now < held.until) return held.value;
  loading ??= (async () => {
    const [l, a, r] = await Promise.allSettled([
      latest(now, fetchImpl),
      safetyAlert(fetchImpl),
      dailyRead(now, fetchImpl),
    ]);
    const settled = <T>(s: PromiseSettledResult<T | null>, before?: T | null) =>
      (s.status === 'fulfilled' ? s.value : null) ?? before ?? null;
    const value: MedicalPulse = {
      latest: settled(l, held?.value.latest),
      alert: settled(a, held?.value.alert),
      read: settled(r, held?.value.read),
    };
    const complete = [l, a, r].every(
      (s) => s.status === 'fulfilled' && s.value !== null,
    );
    held = { until: now + (complete ? FRESH_MS : RETRY_MS), value };
    return value;
  })().finally(() => {
    loading = null;
  });
  return loading;
}
