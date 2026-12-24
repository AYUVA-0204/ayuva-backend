import { forgetPulse, medicalPulse, quickSections } from './pulse';

const NOW = Date.UTC(2026, 11, 24, 9);
const GUIDELINE = {
  id: '1',
  pmid: '1',
  title: 'Management of Bleeding on Oral Anticoagulants: A Guideline.',
  firstPublicationDate: '2026-12-22',
  journalInfo: { journal: { isoabbreviation: 'Chest' } },
  pubTypeList: { pubType: ['Practice Guideline'] },
};
const TRIAL = {
  ...GUIDELINE,
  id: '2',
  pmid: '2',
  title: 'A Randomised Trial.',
  firstPublicationDate: '2026-12-01',
};
const review = (id: string, abstractText: string) => ({
  id,
  pmid: id,
  title: `Review ${id}.`,
  firstPublicationDate: '2026-12-18',
  abstractText,
});
const FULL =
  "<h4>Rationale</h4>Neck pain is common.<h4>Search methods</h4>We searched CENTRAL.<h4>Included studies</h4>We included 12 trials.<h4>Authors' conclusions</h4>Certainty is <b>low</b>.";
const PROTOCOL = '<h4>Objectives</h4>This is a protocol for a Cochrane Review.';
const ALERT = {
  title: 'Progestogen medicines: small increased risk of meningioma',
  link: '/drug-safety-update/progestogen',
  public_timestamp: '2026-12-07T14:09:28Z',
  description: 'Found in large studies.',
};

/** Answers each source by what its address asks for. */
function sources(
  over: {
    guidelines?: unknown[];
    trials?: unknown[];
    reviews?: unknown[];
    alerts?: unknown[] | 'down';
  } = {},
) {
  const asked: URL[] = [];
  const reply = (body: unknown) =>
    Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  const fetchImpl = jest.fn((address: string) => {
    const url = new URL(address);
    asked.push(url);
    if (url.hostname === 'www.gov.uk')
      return over.alerts === 'down'
        ? Promise.reject(new Error('timeout'))
        : reply({ results: over.alerts ?? [ALERT] });
    const query = url.searchParams.get('query') ?? '';
    const result = query.includes('Cochrane')
      ? (over.reviews ?? [review('9', PROTOCOL), review('10', FULL)])
      : query.includes('randomized')
        ? (over.trials ?? [TRIAL])
        : (over.guidelines ?? [GUIDELINE]);
    return reply({ resultList: { result } });
  });
  return { asked, fetchImpl: fetchImpl as unknown as typeof fetch };
}

describe('the live cards under AYUVA Research', () => {
  beforeEach(forgetPulse);

  it('shows the newest guideline, safety update and review, each with its source', async () => {
    const { asked, fetchImpl } = sources();
    const p = await medicalPulse(fetchImpl, NOW);
    expect(p.latest).toMatchObject({
      kind: 'guideline',
      date: '2026-12-22',
      hit: { journal: 'Chest' },
    });
    expect(p.latest?.hit.links.pubmed).toBe(
      'https://pubmed.ncbi.nlm.nih.gov/1/',
    );
    expect(p.alert).toEqual({
      title: ALERT.title,
      summary: ALERT.description,
      date: '2026-12-07',
      url: 'https://www.gov.uk/drug-safety-update/progestogen',
    });
    expect(p.read?.hit.title).toBe('Review 10'); // the protocol has nothing to read yet
    // Issues dated next month are not "the latest".
    const guidelines = asked[0].searchParams.get('query');
    expect(guidelines).toContain('TO 2026-12-24]');
    expect(asked).toHaveLength(3); // no trial asked for when there is a guideline
  });

  it('falls back to a trial when no guideline is recent', async () => {
    const { fetchImpl } = sources({ guidelines: [] });
    const p = await medicalPulse(fetchImpl, NOW);
    expect(p.latest).toMatchObject({ kind: 'trial', date: '2026-12-01' });
  });

  it('keeps only the parts of an abstract worth a quick read', () => {
    expect(quickSections(FULL)).toEqual([
      { heading: 'Rationale', text: 'Neck pain is common.' },
      { heading: 'Included studies', text: 'We included 12 trials.' },
      { heading: "Authors' conclusions", text: 'Certainty is low.' },
    ]);
    expect(quickSections('No headings here.')).toEqual([]);
  });

  it('changes the review from day to day', async () => {
    const reviews = [review('11', FULL), review('12', FULL)];
    const today = await medicalPulse(sources({ reviews }).fetchImpl, NOW);
    forgetPulse();
    const next = await medicalPulse(
      sources({ reviews }).fetchImpl,
      NOW + 86_400_000,
    );
    expect(next.read?.hit.id).not.toBe(today.read?.hit.id);
  });

  it('one source being down leaves the other cards, and it is asked again soon', async () => {
    const first = await medicalPulse(
      sources({ alerts: 'down' }).fetchImpl,
      NOW,
    );
    expect(first.alert).toBeNull();
    expect(first.latest).not.toBeNull();
    expect(first.read).not.toBeNull();
    const again = sources();
    const later = await medicalPulse(again.fetchImpl, NOW + 11 * 60_000);
    expect(later.alert?.title).toBe(ALERT.title);
  });

  it('keeps the last alert when a later refresh fails', async () => {
    await medicalPulse(sources().fetchImpl, NOW);
    const later = await medicalPulse(
      sources({ alerts: 'down' }).fetchImpl,
      NOW + 7 * 3_600_000,
    );
    expect(later.alert?.title).toBe(ALERT.title);
  });

  it('asks the sources once for everyone, for six hours', async () => {
    const { fetchImpl } = sources();
    await Promise.all([
      medicalPulse(fetchImpl, NOW),
      medicalPulse(fetchImpl, NOW),
    ]);
    await medicalPulse(fetchImpl, NOW + 5 * 3_600_000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('only links to pages on GOV.UK', async () => {
    const { fetchImpl } = sources({
      alerts: [{ ...ALERT, link: '//elsewhere.example/x' }],
    });
    expect((await medicalPulse(fetchImpl, NOW)).alert).toBeNull();
  });
});
