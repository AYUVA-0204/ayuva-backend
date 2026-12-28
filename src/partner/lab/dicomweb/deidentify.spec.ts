import * as dicomParser from 'dicom-parser';
import { deidentify } from './deidentify';

const CT = '1.2.840.10008.5.1.4.1.1.2';
const CAPTURE = '1.2.840.10008.5.1.4.1.1.7';

const u16 = (n: number) => Buffer.from([n & 255, n >> 8]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const tag = (g: number, e: number) => Buffer.concat([u16(g), u16(e)]);
const even = (s: string) => Buffer.from(s.length % 2 ? `${s} ` : s);
const text = (g: number, e: number, vr: string, s: string) => {
  const v = even(s);
  return Buffer.concat([tag(g, e), Buffer.from(vr), u16(v.length), v]);
};
const long = (g: number, e: number, vr: string, v: Buffer, length = v.length) =>
  Buffer.concat([tag(g, e), Buffer.from(vr), u16(0), u32(length), v]);
const item = (v: Buffer) =>
  Buffer.concat([tag(0xfffe, 0xe000), u32(v.length), v]);

const pixels = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);

function file({ sop = CT, imageType = 'ORIGINAL\\PRIMARY', burned = '' } = {}) {
  const syntax = text(2, 0x10, 'UI', '1.2.840.10008.1.2.1');
  return Buffer.concat([
    Buffer.alloc(128, 'JANE'),
    Buffer.from('DICM'),
    Buffer.concat([tag(2, 0), Buffer.from('UL'), u16(4), u32(syntax.length)]),
    syntax,
    text(8, 0x08, 'CS', imageType),
    text(8, 0x16, 'UI', sop),
    text(8, 0x18, 'UI', '1.2.3.4'),
    text(8, 0x20, 'DA', '19710203'),
    text(8, 0x60, 'CS', 'CT'),
    text(8, 0x80, 'LO', 'JANE CLINIC'),
    text(8, 0x103e, 'LO', 'Chest for JANE'),
    // Names also hide in sequences, with a known and an open-ended length.
    long(8, 0x1110, 'SQ', item(text(0x10, 0x10, 'PN', 'JANE^DOE'))),
    long(
      8,
      0x1120,
      'SQ',
      Buffer.concat([
        item(text(0x10, 0x10, 'PN', 'JANE^DOE')),
        tag(0xfffe, 0xe0dd),
        u32(0),
      ]),
      0xffffffff,
    ),
    text(9, 0x10, 'LO', 'JANE PRIVATE'),
    text(0x10, 0x10, 'PN', 'JANE^DOE'),
    text(0x10, 0x20, 'LO', 'ID-JANE-7'),
    text(0x10, 0x30, 'DA', '19710203'),
    text(0x18, 0x50, 'DS', '3'),
    text(0x20, 0x32, 'DS', '-10\\-20\\30'),
    text(0x20, 0x4000, 'LT', 'JANE was scanned twice'),
    ...(burned ? [text(0x28, 0x301, 'CS', burned)] : []),
    text(0x28, 0x1050, 'DS', '40'),
    text(0x28, 0x1055, 'LO', 'JANE window'),
    long(0x7fe0, 0x10, 'OW', pixels),
  ]);
}

describe('taking the patient out of a scan', () => {
  it('leaves no trace of them anywhere in the file', () => {
    const original = file();
    const out = deidentify(original)!;
    expect(original.includes('JANE')).toBe(true);
    expect(out.includes('JANE')).toBe(false);
    expect(out.includes('DOE')).toBe(false);
    expect(out.includes('19710203')).toBe(false);
  });

  it('keeps what the picture needs', () => {
    const out = deidentify(file())!;
    const ds = dicomParser.parseDicom(new Uint8Array(out));
    expect(ds.string('x00080018')).toBe('1.2.3.4');
    expect(ds.string('x00200032')).toBe('-10\\-20\\30');
    expect(ds.string('x00281050')).toBe('40');
    const px = ds.elements.x7fe00010;
    expect(out.subarray(px.dataOffset, px.dataOffset + px.length)).toEqual(
      pixels,
    );
  });

  it('refuses images that may show the name in the picture', () => {
    expect(deidentify(file({ sop: CAPTURE }))).toBeNull();
    expect(deidentify(file({ burned: 'YES' }))).toBeNull();
    expect(
      deidentify(file({ imageType: 'DERIVED\\SECONDARY\\SCREEN SAVE' })),
    ).toBeNull();
    expect(deidentify(Buffer.from('not a scan'))).toBeNull();
  });

  it('never changes the stored copy', () => {
    const original = file();
    const before = Buffer.from(original);
    deidentify(original);
    expect(original.equals(before)).toBe(true);
  });
});
