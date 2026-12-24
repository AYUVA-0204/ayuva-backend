import { ServiceUnavailableException } from '@nestjs/common';
import { Types } from 'mongoose';
import { simplifyDocument } from '../../core/records/plain-language';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';
import { ReportInterpreterService } from './report-interpreter.service';

// Reading a PDF's text needs pdf.js, an ES module Jest can't load; the text is given here.
jest.mock('../../core/records/document-text', () => ({
  readDocumentText: jest.fn(),
}));

const USER = new Types.ObjectId().toString();
const RECORD = new Types.ObjectId();
const IN_RANGE = 'Thyroid profile report\nTSH 3.1 uIU/mL 0.4 - 4.5';
const OUT_OF_RANGE = 'Thyroid profile report\nTSH 9.8 uIU/mL 0.4 - 4.5';

/** A summary from before AYUVA read the file: it has no source. */
const SAMPLE = {
  id: 'i1',
  recordId: RECORD,
  aiStatus: 'interpreted',
  releaseStatus: 'released',
  summaryText: 'This blood panel checks how key body systems are functioning.',
  highlightedValues: [
    { label: 'Hemoglobin', value: '13.8 g/dL', status: 'normal' },
  ],
  glossaryTerms: [],
  suggestedQuestions: [],
};

const chain = (result: unknown) => {
  const q: Record<string, jest.Mock> = {
    exec: jest.fn().mockResolvedValue(result),
  };
  q.select = jest.fn(() => q);
  q.lean = jest.fn(() => q);
  return q;
};

function build(opts: { text?: string | Error; stored?: unknown } = {}) {
  let stored = opts.stored ?? null;
  const interpretations = {
    findOne: jest.fn(() => Promise.resolve(stored)),
    findOneAndUpdate: jest.fn((_q: unknown, u: { $set: object }) => {
      stored = { id: 'i1', recordId: RECORD, ...u.$set };
      return Promise.resolve(stored);
    }),
  };
  const records = {
    plainLanguage: jest.fn(() =>
      opts.text instanceof Error
        ? Promise.reject(opts.text)
        : Promise.resolve(simplifyDocument(opts.text ?? '')),
    ),
  };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new ReportInterpreterService(
    interpretations as never,
    {
      findOne: jest.fn().mockResolvedValue({
        _id: RECORD,
        id: RECORD.toString(),
        type: MedicalRecordType.LAB_REPORT,
      }),
    } as never,
    {
      findById: () =>
        chain({
          consent: {
            healthDataProcessingAccepted: true,
            version: '2026-01-01',
            acceptedAt: new Date('2026-01-15T00:00:00Z'),
          },
        }),
    } as never,
    { findOne: () => chain(null) } as never,
    records as never,
    log as never,
  );
  const analyse = () => service.analyse(USER, { recordId: RECORD.toString() });
  return { service, analyse, interpretations, records, log };
}

describe('ReportInterpreterService', () => {
  it('explains the patient’s own document', async () => {
    const { analyse, log } = build({ text: IN_RANGE });
    const out = await analyse();
    expect(out).toMatchObject({
      aiStatus: 'interpreted',
      source: 'rules',
      highlightedValues: [
        {
          label: 'TSH',
          value: '3.1 uIU/mL',
          referenceRange: '0.4 – 4.5 uIU/mL',
          status: 'normal',
        },
      ],
    });
    expect(log.record).toHaveBeenCalledWith(
      expect.objectContaining({ flagged: false, source: 'rules' }),
    );
  });

  it('holds a result outside its range for a reviewer, who can see what it says', async () => {
    const { analyse, interpretations, log } = build({ text: OUT_OF_RANGE });
    const out = await analyse();
    expect(out).toMatchObject({
      aiStatus: 'processing',
      highlightedValues: [],
    });
    expect(
      interpretations.findOneAndUpdate.mock.calls[0][1].$set,
    ).toMatchObject({ releaseStatus: 'held_for_review' });
    const logged = log.record.mock.calls[0][0] as {
      flagged: boolean;
      outcome: { values: string[] };
    };
    expect(logged.flagged).toBe(true);
    expect(logged.outcome.values).toEqual([
      'TSH: 9.8 uIU/mL (high, range 0.4 – 4.5 uIU/mL)',
    ]);
  });

  it('replaces a stored sample instead of showing it', async () => {
    const { analyse, records } = build({ stored: SAMPLE, text: IN_RANGE });
    const out = await analyse();
    expect(records.plainLanguage).toHaveBeenCalledWith(USER, RECORD.toString());
    expect(out.highlightedValues.map((v) => v.label)).toEqual(['TSH']);
  });

  it('never returns a stored sample', async () => {
    const { service } = build({ stored: SAMPLE });
    await expect(service.findOne(USER, RECORD.toString())).rejects.toThrow(
      'Report interpretation not found',
    );
  });

  it('reads the document once', async () => {
    const { analyse, records } = build({ text: IN_RANGE });
    await analyse();
    await analyse();
    expect(records.plainLanguage).toHaveBeenCalledTimes(1);
  });

  it('gives no values for a photo, and tries again next time', async () => {
    const { analyse, records } = build({ text: '' });
    expect(await analyse()).toMatchObject({
      aiStatus: 'unavailable',
      highlightedValues: [],
    });
    await analyse();
    expect(records.plainLanguage).toHaveBeenCalledTimes(2);
  });

  it('stores nothing when the file can’t be opened', async () => {
    const { analyse, interpretations } = build({ text: new Error('ENOENT') });
    await expect(analyse()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(interpretations.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
