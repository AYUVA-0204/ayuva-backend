import { PartnerDocumentsService } from './partner-documents.service';
import { parseJpeg } from '../../common/pdf/simple-pdf';
import type { ProviderDocument } from '../../core/providers/schemas/provider.schema';

// A 2x1 baseline JPEG (SOI, APP0, SOF0 3 components, EOI) - enough for the header parser.
const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000' +
    'ffc0001108000100020301110002110103110100' +
    'ffd9',
  'hex',
);

const docs = new PartnerDocumentsService(
  {} as never,
  {} as never,
  {} as never,
  {} as never,
);

const provider = (letterhead?: object) =>
  ({
    id: 'p1',
    name: 'Orange Labs',
    phone: '+91 80 0000 0000',
    locations: [{ label: 'Main', address: '12 MG Road' }],
    ...(letterhead && { letterhead }),
  }) as unknown as ProviderDocument;

describe('letterhead', () => {
  it('reads JPEG size and components, and rejects anything else', () => {
    expect(parseJpeg(TINY_JPEG)).toMatchObject({
      width: 2,
      height: 1,
      components: 3,
    });
    expect(parseJpeg(Buffer.from('not an image'))).toBeNull();
  });

  it('keeps the Ayuva band when the organisation has not set a letterhead', () => {
    const text = docs.letterheadSamplePdf(provider()).toString('latin1');
    expect(text).toContain('(Orange Labs)');
    expect(text).not.toContain('/Subtype /Image');
  });

  it('prints the custom header lines and footer note', () => {
    const text = docs
      .letterheadSamplePdf(
        provider({
          displayName: 'Orange Labs & Diagnostics',
          tagline: 'NABL accredited',
          registrationLine: 'Reg. no. KA/1234',
          nablNumber: 'MC-2345',
          footerNote: 'Open 24x7',
          accentColor: '#cc5500',
        }),
      )
      .toString('latin1');
    expect(text).toContain('(Orange Labs & Diagnostics)');
    expect(text).toContain('(NABL accredited)');
    expect(text).toContain('(Reg. no. KA/1234)');
    expect(text).toContain('(Accreditation / License no. MC-2345)');
    expect(text).toContain('(Open 24x7)');
    expect(text).toContain('(12 MG Road)');
  });

  it('uses the letterhead when only an accreditation number is set', () => {
    const text = docs
      .letterheadSamplePdf(provider({ nablNumber: ' MC-2345 ' }))
      .toString('latin1');
    expect(text).toContain('(Accreditation / License no. MC-2345)');
  });

  it('sets the header in the chosen font, size and text colour', () => {
    const text = docs
      .letterheadSamplePdf(
        provider({
          displayName: 'Orange Labs',
          fontFamily: 'serif',
          fontSize: 'L',
          textColor: '#ff0000',
        }),
      )
      .toString('latin1');
    expect(text).toContain('/BaseFont /Times-Bold');
    // The name in Times Bold at 17 × 1.15, the address in red Times.
    expect(text).toMatch(/BT \/F5 19\.55 Tf [^\n]*\(Orange Labs\)/);
    expect(text).toMatch(/BT \/F4 [\d.]+ Tf 1 0 0 rg [^\n]*\(12 MG Road\)/);
  });

  it.each([
    ['left', 48],
    ['right', 427.28],
    ['center', 237.64],
  ])('puts the logo on the %s', (logoAlign, x) => {
    const text = docs
      .letterheadSamplePdf(
        provider({ displayName: 'Orange Labs', logoAlign }),
        { logo: { ...parseJpeg(TINY_JPEG)!, width: 1200, height: 300 } },
      )
      .toString('latin1');
    expect(text).toMatch(
      new RegExp(`q 120 0 0 30 ${String(x).replace('.', '\\.')} `),
    );
  });

  it('embeds the logo as an image object', () => {
    const logo = parseJpeg(TINY_JPEG)!;
    const text = docs
      .letterheadSamplePdf(provider({ displayName: 'Orange Labs' }), { logo })
      .toString('latin1');
    expect(text).toContain('/Subtype /Image');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toMatch(/\/XObject << \/Im1 \d+ 0 R >>/);
  });
});
