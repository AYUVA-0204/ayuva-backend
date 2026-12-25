import { hasAdminPermission } from '../common/admin-modules';
import {
  missingFrom,
  slugOf,
  VEDA_TOPICS,
  vedaStatus,
  type VedaCopy,
} from './veda-rules';
import { VEDA_SAMPLES } from './veda-samples';

const copy = (over: Partial<VedaCopy> = {}): VedaCopy => ({
  title: 'Amlodipine',
  subtitle: 'Blood pressure tablet',
  also: ['bp'],
  sections: [{ heading: 'What it’s used for', body: 'High blood pressure.' }],
  caution: 'Don’t stop it on your own.',
  test: 'lipid',
  ...over,
});

describe('vedaStatus', () => {
  it('is a draft until something is live', () => {
    expect(vedaStatus(copy(), undefined)).toBe('draft');
    expect(vedaStatus(copy(), null)).toBe('draft');
  });

  it('is published only while the draft says exactly what patients read', () => {
    expect(vedaStatus(copy(), copy())).toBe('published');
    // Fields a database adds, or another key order, are not an edit.
    const { title, ...rest } = copy();
    expect(vedaStatus(copy(), { ...rest, title, _id: 1 } as VedaCopy)).toBe(
      'published',
    );
  });

  it.each([
    ['caution', { caution: 'Ask your doctor.' }],
    ['a section', { sections: [{ heading: 'Uses', body: 'Angina.' }] }],
    ['search words', { also: ['bp', 'angina'] }],
    ['the lab test', { test: '' }],
  ])('waits for a check again when %s changes', (_, over) => {
    expect(vedaStatus(copy(over), copy())).toBe('changed');
  });
});

describe('slugOf', () => {
  it.each([
    ['Turmeric (Haldi)', 'turmeric-haldi'],
    ['  HbA1c ', 'hba1c'],
    ['Crème Brûlée', 'creme-brulee'],
    ['हल्दी', 'entry'],
    ['x'.repeat(59) + ' y', 'x'.repeat(59)],
  ])('%s', (title, slug) => expect(slugOf(title)).toBe(slug));
});

describe('missingFrom', () => {
  it('lets a complete entry through', () => {
    expect(missingFrom(copy({ also: [], test: '' }))).toEqual([]);
  });

  it('names what is missing', () => {
    expect(
      missingFrom(
        copy({
          subtitle: '',
          caution: '',
          sections: [
            { heading: 'Common side effects', body: '' },
            { heading: '', body: 'x' },
          ],
        }),
      ),
    ).toEqual([
      'a one-line description',
      'the text of “Common side effects”',
      'the text of “a section”',
      'a caution',
    ]);
    expect(missingFrom(copy({ sections: [] }))).toEqual([
      'at least one section',
    ]);
  });
});

describe('the sample entries', () => {
  it('are complete, with ids the app already links to', () => {
    expect(new Set(VEDA_SAMPLES.map((s) => s.slug)).size).toBe(
      VEDA_SAMPLES.length,
    );
    expect([...new Set(VEDA_SAMPLES.map((s) => s.topic))]).toEqual([
      ...VEDA_TOPICS,
    ]);
    for (const s of VEDA_SAMPLES) expect(missingFrom(s)).toEqual([]);
  });
});

describe('hasAdminPermission', () => {
  it.each([
    [['*'], true],
    [['content:*'], true],
    [['content:read', 'content:publish'], true],
    [['content:read', 'content:write'], false],
    [['growth:publish'], false],
    [[], false],
  ])('%j', (perms, may) =>
    expect(hasAdminPermission(perms, 'content:publish')).toBe(may),
  );
});
