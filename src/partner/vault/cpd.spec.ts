import { BadRequestException } from '@nestjs/common';
import { identifyingText, PartnerCpdService } from './partner-cpd.service';

/** A model whose find / findOne chains end in the given value. */
const found = (value: unknown) => {
  const chain = { sort: () => chain, exec: () => Promise.resolve(value) };
  return { find: () => chain, findOne: () => chain } as never;
};

describe('Personal Clinical Reading Log PDF', () => {
  const entry = (title: string, credits: number, accreditingBody = '') => ({
    title,
    credits,
    accreditingBody,
    organiser: 'Chest',
    date: new Date('2026-12-24T00:00:00Z'),
  });
  const actor = {
    userId: '64b000000000000000000001',
    member: { fullName: 'Dr Meera Rao', registrationNumber: 'KMC 1' },
  } as never;

  it('says it is self-recorded, and never calls the hours CME, CPD or credits', async () => {
    const service = new PartnerCpdService(
      found([
        entry('Bleeding on anticoagulants', 0),
        entry('Heart failure update', 2, 'City Physicians Society'),
        entry('Journal club', 1),
      ]),
      found([]),
      found({
        targetCredits: 10,
        cycleStart: new Date('2026-01-01T00:00:00Z'),
        cycleEnd: new Date('2026-12-31T00:00:00Z'),
        council: '',
      }),
    );
    const { buffer, fileName } = await service.exportPdf(actor);
    // The builder writes plain PDF text, line by line.
    const words = [
      ...buffer.toString('latin1').matchAll(/\(((?:\\.|[^)])*)\) Tj/g),
    ]
      .map((m) => m[1])
      .join(' ');
    expect(fileName).toBe(
      'Personal Clinical Reading Log and case logbook Dr Meera Rao.pdf',
    );
    expect(words).toContain('Personal Clinical Reading Log');
    expect(words).toContain('3 of a goal of 10');
    expect(words).toContain('It is not a CME or CPD certificate');
    expect(words).toContain('No certificate: 1'); // the 0-hour reading adds no line of its own
    expect(words).not.toMatch(/credit(?!ed)/i);
    expect(words).not.toMatch(/accrediting body|CPD \/ CME/i);
  });
});

describe('case logbook de-identification', () => {
  it.each([
    ['call 98765 43210 for review', 'a phone number'],
    ['mail ramesh@example.com', 'an email address'],
    ['Aadhaar 1234 5678 9012', 'an ID number'],
    ['UHID 22341 referred', 'a hospital or ID number'],
    ['born 12/03/1984', 'a date (use the date field)'],
    ['Mrs Sharma had a fall', 'a name'],
  ])('flags "%s"', (text, what) => {
    expect(identifyingText(text)).toBe(what);
  });

  it.each([
    'Acute appendicitis, perforated',
    'Lap appendicectomy under GA, 45 min',
    'HbA1c 9.2 → 7.1 in 3 months',
    'Type 2 diabetes with CKD stage 3a',
  ])('lets clinical text through: "%s"', (text) => {
    expect(identifyingText(text)).toBeNull();
  });

  it('refuses to save a case with an identifier', async () => {
    const service = new PartnerCpdService(
      null as never,
      { countDocuments: () => Promise.resolve(0), create: jest.fn() } as never,
      null as never,
    );
    await expect(
      service.addCase({ userId: '64b000000000000000000001' } as never, {
        date: '2026-12-01',
        ageBand: '30-44',
        setting: 'opd',
        role: 'managed',
        diagnosis: 'Viral fever',
        learning: 'Mr Kumar responded well',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
