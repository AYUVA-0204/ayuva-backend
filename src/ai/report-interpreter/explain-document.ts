import type {
  PlainLanguageGuide,
  ValueReading,
} from '../../core/records/plain-language';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';
import {
  GlossaryTerm,
  HighlightedValue,
  HighlightedValueStatus,
  ReportAiStatus,
} from './schemas/report-interpretation.schema';

export interface DocumentExplanation {
  aiStatus: ReportAiStatus.INTERPRETED | ReportAiStatus.UNAVAILABLE;
  summaryText: string;
  highlightedValues: HighlightedValue[];
  glossaryTerms: GlossaryTerm[];
  suggestedQuestions: string[];
}

/** Things to ask, by kind of document. They say nothing about what it contains. */
const QUESTIONS: Record<MedicalRecordType, string[]> = {
  [MedicalRecordType.LAB_REPORT]: [
    'Should I repeat any of these tests, and if so when?',
    'Do these results change anything about my current medications?',
  ],
  [MedicalRecordType.SCAN]: [
    'What does this report mean in practical terms?',
    'Do I need any follow-up imaging?',
    'Should this change any of my current activities?',
  ],
  [MedicalRecordType.PRESCRIPTION]: [
    'What should I do if I miss a dose?',
    'Are there foods or other medications I should avoid with this?',
    'How will I know if this is working?',
  ],
  [MedicalRecordType.DISCHARGE]: [
    'What symptoms should prompt me to seek care again?',
    'When exactly should my follow-up be scheduled?',
    'Is there anything I should avoid while recovering?',
  ],
  [MedicalRecordType.INSURANCE]: [
    'Is this treatment covered under my policy?',
    'What documents does the hospital need for a cashless claim?',
  ],
  [MedicalRecordType.VACCINATION]: [
    'Am I due for any further doses?',
    'Do I need this record for travel or school?',
  ],
  [MedicalRecordType.CERTIFICATE]: [
    'Who needs a copy of this certificate?',
    'Does this certificate need to be renewed?',
  ],
  [MedicalRecordType.BILL]: [
    'Can I claim any of this from my insurance?',
    'Is anything on this bill still to be paid?',
  ],
};

const STATUS: Record<ValueReading['position'], HighlightedValueStatus> = {
  below: HighlightedValueStatus.LOW,
  within: HighlightedValueStatus.NORMAL,
  above: HighlightedValueStatus.HIGH,
};

/** Results named in the summary before it says "and 3 more". */
const MAX_NAMED = 3;

const number = (n: number) =>
  n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** "a", "a and b", "a, b and c". */
const list = (items: string[]) =>
  items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

function summaryOfResults(values: ValueReading[]): string {
  const outside = values.filter((v) => v.position !== 'within');
  const inside = values.length - outside.length;
  const named = outside
    .slice(0, MAX_NAMED)
    .map((v) => `${v.name} is ${v.position} its range`);
  if (outside.length > MAX_NAMED)
    named.push(`${outside.length - MAX_NAMED} more are outside theirs`);

  const found =
    values.length === 1
      ? 'AYUVA read 1 result on this report that has a range printed beside it.'
      : `AYUVA read ${values.length} results on this report that have a range printed beside them.`;
  const within =
    inside === 0
      ? ''
      : inside === values.length
        ? inside === 1
          ? 'It’s within its range.'
          : `All ${inside} are within their ranges.`
        : inside === 1
          ? '1 is within its range.'
          : `${inside} are within their ranges.`;
  return [
    found,
    within,
    named.length ? `${list(named)}.` : '',
    'Any other results on the report aren’t listed here, so keep the full report beside this. Your doctor can tell you what they mean for you.',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * The patient's "Explain" page for one document, built only from what the
 * document says (core/records/plain-language.ts): each result against the range
 * printed beside it, and what the medical words mean. Never a diagnosis, and
 * never a value that isn't on the page. A document it can't read says so.
 */
export function explainDocument(
  type: MedicalRecordType,
  guide: PlainLanguageGuide,
): DocumentExplanation {
  // Other documents carry doses, dates and policy numbers that aren't results.
  const isLab = type === MedicalRecordType.LAB_REPORT;
  const values = isLab ? guide.values : [];

  if (!values.length && !guide.terms.length)
    return {
      aiStatus: ReportAiStatus.UNAVAILABLE,
      summaryText: guide.textRead
        ? 'AYUVA read this document but didn’t find any results or medical words it can explain. Your doctor, or whoever gave it to you, can go through it with you.'
        : 'AYUVA couldn’t find any text to read in this document, which is usual for photos and scanned copies. A PDF sent by the lab or hospital usually works. You can still view, share and attach this one.',
      highlightedValues: [],
      glossaryTerms: [],
      suggestedQuestions: [],
    };

  return {
    aiStatus: ReportAiStatus.INTERPRETED,
    summaryText: values.length
      ? summaryOfResults(values)
      : `AYUVA read this document${isLab ? ' but couldn’t find any results with a range printed beside them, so none are listed' : ''}. The medical words it uses are explained below. Your doctor can tell you what it means for you.`,
    highlightedValues: values.map((v) => ({
      label: v.name,
      value: `${number(v.value)} ${v.unit}`.trim(),
      referenceRange: `${number(v.low)} – ${number(v.high)} ${v.unit}`.trim(),
      status: STATUS[v.position],
    })),
    glossaryTerms: guide.terms.map((t) => ({
      term: t.term,
      definition: t.plain,
    })),
    suggestedQuestions: [
      ...values
        .filter((v) => v.position !== 'within')
        .slice(0, MAX_NAMED)
        .map(
          (v) =>
            `My ${v.name} is ${v.position} the range on this report. What does that mean for me?`,
        ),
      ...(QUESTIONS[type] ?? []),
    ],
  };
}
