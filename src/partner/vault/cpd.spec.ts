import { BadRequestException } from '@nestjs/common';
import { identifyingText, PartnerCpdService } from './partner-cpd.service';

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
