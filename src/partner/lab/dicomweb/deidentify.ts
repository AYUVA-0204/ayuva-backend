import * as dicomParser from 'dicom-parser';
import type { DataSet } from 'dicom-parser';

/**
 * Takes the patient out of a DICOM file before it leaves the organisation.
 * Everything is blanked except what's needed to draw the picture and place it
 * in the body, so an unknown or private field can't carry a name through.
 * Study, series and image UIDs stay: the shared view is matched by them.
 */

const PIXEL_DATA = 'x7fe00010';
const DEFLATED = '1.2.840.10008.1.2.1.99';

const KEEP = new Set([
  // File meta: how to read the rest.
  'x00020000',
  'x00020001',
  'x00020002',
  'x00020003',
  'x00020010',
  'x00020012',
  // What kind of image it is.
  'x00080005',
  'x00080008',
  'x00080016',
  'x00080018',
  'x00080060',
  'x00180015',
  'x00180050',
  'x00180088',
  'x00185100',
  // Where it belongs.
  'x0020000d',
  'x0020000e',
  'x00200011',
  'x00200013',
  'x00200020',
  'x00200032',
  'x00200037',
  'x00200052',
  'x00200060',
  'x00201041',
  'x00541001',
  PIXEL_DATA,
]);
// Group 0028 describes the pixels (size, depth, window), apart from a few free-text notes.
const PIXEL_NOTES = new Set(['x00281055', 'x00283003', 'x00284000']);
const kept = (tag: string) =>
  KEEP.has(tag) || (tag.startsWith('x0028') && !PIXEL_NOTES.has(tag));

/** CT, MR and PET images. Scanned pages, screen grabs and ultrasound often show the name in the picture. */
const SHAREABLE = new Set([
  '1.2.840.10008.5.1.4.1.1.2',
  '1.2.840.10008.5.1.4.1.1.2.1',
  '1.2.840.10008.5.1.4.1.1.4',
  '1.2.840.10008.5.1.4.1.1.4.1',
  '1.2.840.10008.5.1.4.1.1.128',
  '1.2.840.10008.5.1.4.1.1.130',
]);

export const SHAREABLE_MODALITIES = ['CT', 'MR', 'PT'];

function shareable(ds: DataSet): boolean {
  return (
    ds.string('x00020010') !== DEFLATED &&
    SHAREABLE.has(ds.string('x00080016') ?? '') &&
    ds.string('x00280301')?.trim().toUpperCase() !== 'YES' &&
    !/SCREEN|REPORT|DOSE|TEXT/i.test(ds.string('x00080008') ?? '')
  );
}

/** Blanks values in place, so the file's structure doesn't change. False when one can't be blanked safely. */
function blank(
  ds: DataSet,
  out: Buffer,
  keep: (tag: string) => boolean,
): boolean {
  for (const [tag, el] of Object.entries(ds.elements)) {
    if (el.items) {
      const inside = keep(tag) ? keep : () => false;
      for (const item of el.items)
        if (item.dataSet && !blank(item.dataSet, out, inside)) return false;
      continue;
    }
    if (keep(tag)) continue;
    if (el.hadUndefinedLength) return false;
    out.fill(0, el.dataOffset, el.dataOffset + el.length);
  }
  return true;
}

/** A copy without the patient in it, or null when that can't be promised. */
export function deidentify(buffer: Buffer): Buffer | null {
  const out = Buffer.from(buffer);
  try {
    const ds = dicomParser.parseDicom(
      new Uint8Array(out.buffer, out.byteOffset, out.byteLength),
    );
    if (!shareable(ds) || !blank(ds, out, kept)) return null;
  } catch {
    return null;
  }
  // The preamble is free space some scanners write into.
  out.fill(0, 0, 128);
  return out;
}
