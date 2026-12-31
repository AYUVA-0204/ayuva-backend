/**
 * Minimal, dependency-free PDF writer for server-generated clinical documents
 * (e-prescriptions, visit summaries, lab reports, discharge summaries) that
 * land in the patient's Medical Vault. Uses the PDF standard-14 Helvetica
 * family with WinAnsi encoding, so no fonts are embedded and the output opens
 * in any viewer. Flow layout: wrapped text, key/value grids and tables with
 * automatic page breaks, plus a footer with page numbers.
 */

import { deflateSync, inflateSync } from 'node:zlib';

export type Rgb = [number, number, number];
type FontKey =
  'regular' | 'bold' | 'italic' | 'serif' | 'serifBold' | 'mono' | 'monoBold';

/** Typefaces a letterhead can be set in: Helvetica, Times or Courier. */
export const LETTERHEAD_FONTS = ['sans', 'serif', 'mono'] as const;
export type LetterheadFont = (typeof LETTERHEAD_FONTS)[number];
export const LETTERHEAD_SIZES = ['S', 'M', 'L'] as const;
export type LetterheadSize = (typeof LETTERHEAD_SIZES)[number];
export const LOGO_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type LogoAlignment = (typeof LOGO_ALIGNMENTS)[number];

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;

// Helvetica / Helvetica-Bold advance widths for WinAnsi codes 32..126 (AFM, 1/1000 em).
// Helvetica-Oblique shares Helvetica's metrics.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584,
  584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
  556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556,
  500, 389, 280, 389, 584,
];

// Times-Roman / Times-Bold, for letterheads set in a serif face.
const TIMES = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250,
  278, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564,
  564, 444, 921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611,
  889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333,
  278, 333, 469, 500, 333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278,
  500, 278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500,
  444, 480, 200, 480, 541,
];
const TIMES_BOLD = [
  250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250,
  278, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570,
  570, 500, 930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667,
  944, 722, 778, 611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333,
  278, 333, 581, 500, 333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333,
  556, 278, 833, 556, 500, 556, 556, 444, 389, 333, 556, 500, 722, 500, 500,
  444, 394, 220, 394, 520,
];
/** Every Courier character is this wide. */
const COURIER_WIDTH = 600;

const LETTERHEAD_FACE: Record<LetterheadFont, [FontKey, FontKey]> = {
  sans: ['regular', 'bold'],
  serif: ['serif', 'serifBold'],
  mono: ['mono', 'monoBold'],
};
const LETTERHEAD_SCALE: Record<LetterheadSize, number> = {
  S: 0.88,
  M: 1,
  L: 1.15,
};

/** Each font's name in the page resources, with its standard-14 name and metrics (null: fixed width). */
const FONTS: Record<
  FontKey,
  { ref: string; base: string; widths: number[] | null }
> = {
  regular: { ref: 'F1', base: 'Helvetica', widths: HELVETICA },
  bold: { ref: 'F2', base: 'Helvetica-Bold', widths: HELVETICA_BOLD },
  italic: { ref: 'F3', base: 'Helvetica-Oblique', widths: HELVETICA },
  serif: { ref: 'F4', base: 'Times-Roman', widths: TIMES },
  serifBold: { ref: 'F5', base: 'Times-Bold', widths: TIMES_BOLD },
  mono: { ref: 'F6', base: 'Courier', widths: null },
  monoBold: { ref: 'F7', base: 'Courier-Bold', widths: null },
};

// Unicode → WinAnsi byte for the characters clinical text commonly uses.
const WIN_ANSI: Record<string, [number, number]> = {
  '–': [0x96, 556], // en dash
  '—': [0x97, 1000], // em dash
  '•': [0x95, 350], // bullet
  '‘': [0x91, 222],
  '’': [0x92, 222],
  '“': [0x93, 333],
  '”': [0x94, 333],
  '…': [0x85, 1000],
  '°': [0xb0, 400],
  '·': [0xb7, 278],
  '×': [0xd7, 584],
  µ: [0xb5, 556],
  '±': [0xb1, 584],
  '©': [0xa9, 737],
  '≤': [0x3c, 584], // ≤ → <
  '≥': [0x3e, 584], // ≥ → >
};

/** Characters with no WinAnsi glyph, rewritten before encoding. */
const REWRITE: Record<string, string> = { '₹': 'Rs.', '→': '->', '←': '<-' };

/** One signer of a document. */
export interface SignatureBlock {
  /** Who signed, then the small print under it. */
  lines: string[];
  image?: PdfJpeg;
}

/** A JPEG ready to embed: the raw file bytes plus what the PDF image dictionary needs. */
export interface PdfJpeg {
  data: Buffer;
  width: number;
  height: number;
  components: 1 | 3 | 4;
  /** The pixels are zlib-compressed rows (a converted PNG), not a JPEG file. */
  flate?: boolean;
}

/** Above this many pixels a PNG isn't unpacked (a small file can hold a huge picture). */
const PNG_MAX_PIXELS = 6_000_000;

/**
 * Reads an 8-bit PNG (grey, RGB or RGBA, as browsers write them) for a PDF.
 * Transparent parts go black, the background scans are read on. Null if it
 * isn't one.
 */
export function parsePng(data: Buffer): PdfJpeg | null {
  if (data.length < 45 || data.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n')
    return null;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  const channels = ({ 0: 1, 2: 3, 6: 4 } as Record<number, number>)[data[25]];
  if (
    data.toString('latin1', 12, 16) !== 'IHDR' ||
    !width ||
    !height ||
    width * height > PNG_MAX_PIXELS ||
    data[24] !== 8 ||
    !channels ||
    data[28] !== 0
  )
    return null;
  const parts: Buffer[] = [];
  for (let at = 8; at + 12 <= data.length;) {
    const length = data.readUInt32BE(at);
    const type = data.toString('latin1', at + 4, at + 8);
    if (at + 12 + length > data.length || type === 'IEND') break;
    if (type === 'IDAT') parts.push(data.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const stride = width * channels;
  const size = (stride + 1) * height;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(parts), { maxOutputLength: size });
  } catch {
    return null;
  }
  if (raw.length !== size) return null;

  const components = channels === 1 ? 1 : 3;
  const out = Buffer.alloc(width * height * components);
  let above: Buffer = Buffer.alloc(stride);
  let o = 0;
  for (let y = 0; y < height; y++) {
    const from = y * (stride + 1);
    const filter = raw[from];
    if (filter > 4) return null;
    const row = raw.subarray(from + 1, from + 1 + stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = above[i];
      const c = i >= channels ? above[i - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[i] = (row[i] + add) & 255;
    }
    for (let i = 0; i < stride; i += channels) {
      const alpha = channels === 4 ? row[i + 3] / 255 : 1;
      for (let k = 0; k < components; k++)
        out[o++] = Math.round(row[i + k] * alpha);
    }
    above = row;
  }
  return { data: deflateSync(out), width, height, components, flate: true };
}

/** Reads size and colour components from a baseline/progressive JPEG; null if it isn't one. */
export function parseJpeg(data: Buffer): PdfJpeg | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < data.length) {
    if (data[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = data[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (
      marker === 0xd8 ||
      (marker >= 0xd0 && marker <= 0xd7) ||
      marker === 0x01
    ) {
      i += 2;
      continue;
    }
    const len = data.readUInt16BE(i + 2);
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      const height = data.readUInt16BE(i + 5);
      const width = data.readUInt16BE(i + 7);
      const components = data[i + 9];
      if (!width || !height || ![1, 3, 4].includes(components)) return null;
      return { data, width, height, components: components as 1 | 3 | 4 };
    }
    i += 2 + len;
  }
  return null;
}

export interface LetterheadOptions {
  title: string;
  /** Address, contact and registration lines under the title. */
  lines?: string[];
  /** Document reference on the right (order no., Rx no.). */
  right?: string;
  logo?: PdfJpeg;
  accent?: Rgb;
  font?: LetterheadFont;
  size?: LetterheadSize;
  /** Colour of the lines under the name. */
  textColor?: Rgb;
  logoAlign?: LogoAlignment;
}

export interface TextOptions {
  size?: number;
  font?: FontKey;
  color?: Rgb;
  indent?: number;
  gapAfter?: number;
  lineHeight?: number;
}

export interface TableColumn {
  header: string;
  /** Fraction of the content width; columns should sum to 1. */
  width: number;
  align?: 'left' | 'right';
}

const COLORS = {
  ink: [0.1, 0.16, 0.16] as Rgb,
  muted: [0.42, 0.47, 0.5] as Rgb,
  brand: [0.055, 0.486, 0.482] as Rgb,
  rule: [0.85, 0.88, 0.89] as Rgb,
  zebra: [0.96, 0.975, 0.975] as Rgb,
};

export class PdfBuilder {
  readonly colors = COLORS;
  private readonly margin: number;
  private readonly pages: string[][] = [];
  private y = 0;
  private footerText = '';
  private footerNote = '';
  private readonly images: PdfJpeg[] = [];

  constructor(private readonly opts: { title?: string; margin?: number } = {}) {
    this.margin = opts.margin ?? 48;
    this.newPage();
  }

  get contentWidth() {
    return PAGE_W - this.margin * 2;
  }

  /** Small grey line printed at the bottom of every page, next to the page number. */
  footer(text: string) {
    this.footerText = text;
    return this;
  }

  /** Organisation's own line, centred above the page number on every page. */
  footerLine(text: string) {
    this.footerNote = text.trim();
    return this;
  }

  /**
   * Organisation letterhead on a white page: optional logo (left, right, or
   * centred above the name), the name and detail lines, the document reference
   * on the right and a coloured rule underneath. Call it first, instead of `banner`.
   */
  letterhead(o: LetterheadOptions) {
    const accent = o.accent ?? COLORS.brand;
    const [face, faceBold] = LETTERHEAD_FACE[o.font ?? 'sans'];
    const scale = LETTERHEAD_SCALE[o.size ?? 'M'];
    const align = o.logoAlign ?? 'left';
    const centred = align === 'center';
    const top = PAGE_H - this.margin + 8;
    const maxLogoH = 56;
    const maxLogoW = 120;
    let textX = this.margin;
    let rightEdge = PAGE_W - this.margin;
    let textTop = top;
    let height = 0;
    if (o.logo) {
      const fitted = Math.min(
        maxLogoW / o.logo.width,
        maxLogoH / o.logo.height,
      );
      const w = o.logo.width * fitted;
      const h = o.logo.height * fitted;
      const x = centred
        ? (PAGE_W - w) / 2
        : align === 'right'
          ? rightEdge - w
          : this.margin;
      const id = this.images.push(o.logo);
      this.raw(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(top - h)} cm /Im${id} Do Q`);
      if (centred) textTop = top - h - 6;
      else if (align === 'right') rightEdge = x - 14;
      else textX = this.margin + w + 14;
      height = h;
    }
    const rightW = o.right ? this.measure(o.right, 10, 'bold') + 20 : 0;
    // Centred text keeps clear of the reference on both sides, so it stays in the middle.
    const room = centred
      ? this.contentWidth - rightW * 2
      : rightEdge - textX - rightW;
    const place = (text: string, size: number, font: FontKey) =>
      centred ? (PAGE_W - this.measure(text, size, font)) / 2 : textX;
    const titleSize = 17 * scale;
    let ty = textTop - 15 * scale;
    const title = this.fit(o.title, room, titleSize, faceBold);
    this.raw(
      this.textOp(
        title,
        place(title, titleSize, faceBold),
        ty,
        titleSize,
        faceBold,
        accent,
      ),
    );
    // Up to five detail lines: tagline, address, contact, registration, accreditation.
    const lineSize = 8.5 * scale;
    for (const detail of (o.lines ?? []).filter(Boolean).slice(0, 5)) {
      ty -= 12.5 * scale;
      const line = this.fit(detail, room, lineSize, face);
      this.raw(
        this.textOp(
          line,
          place(line, lineSize, face),
          ty,
          lineSize,
          face,
          o.textColor ?? COLORS.muted,
        ),
      );
    }
    if (o.right)
      this.raw(
        this.textOp(
          o.right,
          rightEdge - (rightW - 20),
          top - 15,
          10,
          'bold',
          COLORS.ink,
        ),
      );
    const bottom = Math.min(top - height, ty - 6);
    this.rect(this.margin, bottom - 4, this.contentWidth, 2.2, accent);
    this.y = PAGE_H - bottom + 18;
    return this;
  }

  /** Full-bleed letterhead band across the top of the first page. Call it first. */
  banner(title: string, subtitle?: string, right?: string) {
    const h = subtitle ? 80 : 62;
    const rightW = right ? this.measure(right, 10, 'bold') + 20 : 0;
    this.rect(0, PAGE_H - h, PAGE_W, h, COLORS.brand);
    this.raw(
      this.textOp(
        this.fit(title, this.contentWidth - rightW, 17, 'bold'),
        this.margin,
        PAGE_H - 36,
        17,
        'bold',
        [1, 1, 1],
      ),
    );
    if (subtitle) {
      this.raw(
        this.textOp(
          this.fit(subtitle, this.contentWidth - rightW, 10, 'regular'),
          this.margin,
          PAGE_H - 56,
          10,
          'regular',
          [0.88, 0.96, 0.96],
        ),
      );
    }
    if (right) {
      this.raw(
        this.textOp(
          right,
          PAGE_W - this.margin - (rightW - 20),
          PAGE_H - 36,
          10,
          'bold',
          [1, 1, 1],
        ),
      );
    }
    this.y = h + 20;
    return this;
  }

  heading(text: string, size = 12) {
    this.space(6);
    this.text(text.toUpperCase(), {
      size,
      font: 'bold',
      color: COLORS.brand,
      gapAfter: 2,
    });
    this.hr();
    return this;
  }

  text(text: string, o: TextOptions = {}) {
    const size = o.size ?? 10;
    const font = o.font ?? 'regular';
    const lh = o.lineHeight ?? size * 1.38;
    const indent = o.indent ?? 0;
    for (const paragraph of String(text ?? '').split(/\r?\n/)) {
      const lines = this.wrap(
        paragraph,
        this.contentWidth - indent,
        size,
        font,
      );
      for (const line of lines) {
        this.ensure(lh);
        this.raw(
          this.textOp(
            line,
            this.margin + indent,
            PAGE_H - this.y - size,
            size,
            font,
            o.color ?? COLORS.ink,
          ),
        );
        this.y += lh;
      }
    }
    this.y += o.gapAfter ?? 4;
    return this;
  }

  /** Label/value grid, e.g. Patient / Date / Doctor, laid out in `columns` columns. */
  keyValues(pairs: [string, string][], columns = 2) {
    const colW = this.contentWidth / columns;
    for (let i = 0; i < pairs.length; i += columns) {
      const row = pairs.slice(i, i + columns);
      const heights = row.map(
        ([, v]) => this.wrap(v || '—', colW - 8, 10, 'bold').length,
      );
      const h = 12 + Math.max(...heights) * 13 + 6;
      this.ensure(h);
      row.forEach(([k, v], c) => {
        const x = this.margin + c * colW;
        this.raw(
          this.textOp(
            k.toUpperCase(),
            x,
            PAGE_H - this.y - 8,
            7.5,
            'bold',
            COLORS.muted,
          ),
        );
        this.wrap(v || '—', colW - 8, 10, 'bold').forEach((line, li) => {
          this.raw(
            this.textOp(
              line,
              x,
              PAGE_H - this.y - 22 - li * 13,
              10,
              'bold',
              COLORS.ink,
            ),
          );
        });
      });
      this.y += h;
    }
    return this;
  }

  table(
    columns: TableColumn[],
    rows: string[][],
    opts: { size?: number; rowColors?: (Rgb | null)[] } = {},
  ) {
    const size = opts.size ?? 9.5;
    const lh = size * 1.32;
    const widths = columns.map((c) => c.width * this.contentWidth);
    const drawHeader = () => {
      const h = lh + 8;
      this.ensure(h + lh + 8);
      this.rect(
        this.margin,
        PAGE_H - this.y - h,
        this.contentWidth,
        h,
        [0.9, 0.95, 0.95],
      );
      let x = this.margin;
      columns.forEach((c, i) => {
        const label = c.header.toUpperCase();
        const tx =
          c.align === 'right'
            ? x + widths[i] - 6 - this.measure(label, 7.5, 'bold')
            : x + 6;
        this.raw(
          this.textOp(
            label,
            tx,
            PAGE_H - this.y - h + 7,
            7.5,
            'bold',
            COLORS.brand,
          ),
        );
        x += widths[i];
      });
      this.y += h;
    };
    drawHeader();
    rows.forEach((row, ri) => {
      const cells = row.map((cell, i) =>
        this.wrap(
          cell ?? '',
          widths[i] - 12,
          size,
          i === 0 ? 'bold' : 'regular',
        ),
      );
      const h = Math.max(...cells.map((c) => c.length)) * lh + 8;
      if (this.y + h > PAGE_H - this.margin - 24) {
        this.newPage();
        drawHeader();
      }
      const fill = opts.rowColors?.[ri] ?? (ri % 2 === 1 ? COLORS.zebra : null);
      if (fill)
        this.rect(this.margin, PAGE_H - this.y - h, this.contentWidth, h, fill);
      let x = this.margin;
      cells.forEach((lines, i) => {
        lines.forEach((line, li) => {
          const font: FontKey = i === 0 ? 'bold' : 'regular';
          const tx =
            columns[i].align === 'right'
              ? x + widths[i] - 6 - this.measure(line, size, font)
              : x + 6;
          this.raw(
            this.textOp(
              line,
              tx,
              PAGE_H - this.y - 4 - size - li * lh,
              size,
              font,
              COLORS.ink,
            ),
          );
        });
        x += widths[i];
      });
      this.y += h;
      this.line(
        this.margin,
        PAGE_H - this.y,
        this.margin + this.contentWidth,
        PAGE_H - this.y,
        COLORS.rule,
        0.5,
      );
    });
    this.y += 6;
    return this;
  }

  hr(color: Rgb = COLORS.rule) {
    this.ensure(8);
    this.line(
      this.margin,
      PAGE_H - this.y - 2,
      this.margin + this.contentWidth,
      PAGE_H - this.y - 2,
      color,
      0.75,
    );
    this.y += 8;
    return this;
  }

  /**
   * Line drawings (clinical sketches), two to a row, each scaled into a frame
   * with its caption underneath. Paths are polylines in a viewW × viewH space.
   */
  drawings(
    items: {
      caption: string;
      paths: {
        points: number[];
        color: Rgb;
        width: number;
        dashed?: boolean;
        closed?: boolean;
      }[];
      labels?: { x: number; y: number; text: string }[];
    }[],
    viewW: number,
    viewH: number,
    boxH = 230,
  ) {
    const gap = 16;
    const cellW = (this.contentWidth - gap) / 2;
    const scale = Math.min(cellW / viewW, boxH / viewH);
    const drawW = viewW * scale;
    for (let i = 0; i < items.length; i += 2) {
      this.ensure(boxH + 26);
      const top = this.y;
      const row = items.slice(i, i + 2);
      row.forEach((item, j) => {
        const x0 = this.margin + j * (cellW + gap);
        const ox = x0 + (cellW - drawW) / 2;
        const X = (x: number) => ox + x * scale;
        const Y = (y: number) => PAGE_H - top - y * scale;
        this.raw(
          `q ${rgb(COLORS.rule)} RG 0.6 w ${n(x0)} ${n(PAGE_H - top - boxH)} ${n(cellW)} ${n(boxH)} re S Q`,
        );
        for (const path of item.paths) {
          const pts = path.points;
          if (pts.length < 2) continue;
          // A single point (a tap) still shows, as a dot.
          const xs = pts.length === 2 ? [...pts, pts[0] + 0.01, pts[1]] : pts;
          const seg = [`${n(X(xs[0]))} ${n(Y(xs[1]))} m`];
          for (let k = 2; k + 1 < xs.length; k += 2)
            seg.push(`${n(X(xs[k]))} ${n(Y(xs[k + 1]))} l`);
          this.raw(
            `q ${rgb(path.color)} RG ${n(Math.max(0.4, path.width * scale))} w 1 J 1 j ${path.dashed ? '[3 3] 0 d ' : ''}${seg.join(' ')}${path.closed ? ' h' : ''} S Q`,
          );
        }
        for (const l of item.labels ?? [])
          this.raw(
            this.textOp(l.text, X(l.x), Y(l.y), 9, 'bold', COLORS.muted),
          );
        if (item.caption)
          this.raw(
            this.textOp(
              this.fit(item.caption, cellW, 9, 'regular'),
              x0,
              PAGE_H - top - boxH - 12,
              9,
              'regular',
              COLORS.ink,
            ),
          );
      });
      this.y = top + boxH + 22;
    }
    return this;
  }

  space(pts: number) {
    this.y += pts;
    return this;
  }

  /** A picture across the page, with its caption underneath. */
  image(image: PdfJpeg, caption?: string, maxH = 270) {
    const w = Math.min(this.contentWidth, (image.width * maxH) / image.height);
    const h = (image.height * w) / image.width;
    this.ensure(h + 40);
    const id = this.images.push(image);
    this.y += 8;
    this.raw(
      `q ${n(w)} 0 0 ${n(h)} ${n(this.margin + (this.contentWidth - w) / 2)} ${n(PAGE_H - this.y - h)} cm /Im${id} Do Q`,
    );
    this.y += h + 8;
    return caption ? this.text(caption) : this;
  }

  /** A QR code with lines of text beside it. */
  qr(
    modules: { size: number; data: ArrayLike<number> },
    lines: string[],
    side = 96,
  ) {
    this.ensure(side + 12);
    const cell = side / modules.size;
    const top = PAGE_H - this.y;
    for (let i = 0; i < modules.data.length; i++)
      if (modules.data[i])
        this.rect(
          this.margin + (i % modules.size) * cell,
          top - (Math.floor(i / modules.size) + 1) * cell,
          // A hair wider, so no light lines show between squares.
          cell + 0.1,
          cell + 0.1,
          COLORS.ink,
        );
    lines.forEach((l, i) =>
      this.raw(
        this.textOp(
          l,
          this.margin + side + 18,
          top - 24 - i * 16,
          i === 0 ? 13 : 10,
          i === 0 ? 'bold' : 'regular',
          i === 0 ? COLORS.ink : COLORS.muted,
        ),
      ),
    );
    this.y += side + 12;
    return this;
  }

  /**
   * A signature block: a rule with the signer's details beneath it,
   * right-aligned, and the signer's signature image above the rule if given.
   */
  signature(lines: string[], image?: PdfJpeg) {
    return this.signatures([null, { lines, image }]);
  }

  /** Two signers side by side, their rules level; null leaves that half empty. */
  signatures(
    blocks: [left: SignatureBlock | null, right: SignatureBlock | null],
  ) {
    const w = 220;
    const heightOf = (image?: PdfJpeg) =>
      image ? Math.min(44, (image.height * 160) / image.width) : 0;
    const imgH = Math.max(...blocks.map((b) => heightOf(b?.image)));
    const rows = Math.max(...blocks.map((b) => b?.lines.length ?? 0));
    this.ensure(30 + imgH + rows * 13);
    this.space(18);
    if (imgH) this.y += imgH + 2;
    const rule = this.y;
    blocks.forEach((b, side) => {
      if (!b) return;
      const x = this.margin + (side ? this.contentWidth - w : 0);
      if (b.image) {
        const h = heightOf(b.image);
        const id = this.images.push(b.image);
        this.raw(
          `q ${n((b.image.width * h) / b.image.height)} 0 0 ${n(h)} ${n(x)} ${n(PAGE_H - rule + 2)} cm /Im${id} Do Q`,
        );
      }
      this.line(x, PAGE_H - rule, x + w, PAGE_H - rule, COLORS.ink, 0.75);
      let y = rule + 4;
      b.lines.forEach((l, i) => {
        const size = i === 0 ? 10 : 8.5;
        const font = i === 0 ? 'bold' : 'regular';
        this.raw(
          this.textOp(
            // A long line on the left would run into the other signer.
            side ? l : this.fit(l, w + 20, size, font),
            x,
            PAGE_H - y - 10,
            size,
            font,
            i === 0 ? COLORS.ink : COLORS.muted,
          ),
        );
        y += i === 0 ? 14 : 12;
      });
      this.y = Math.max(this.y, y);
    });
    return this;
  }

  build(): Buffer {
    const total = this.pages.length;
    this.pages.forEach((ops, i) => {
      const label = `Page ${i + 1} of ${total}`;
      const y = 26;
      this.lineOn(
        ops,
        this.margin,
        y + 12,
        PAGE_W - this.margin,
        y + 12,
        COLORS.rule,
        0.5,
      );
      if (this.footerNote) {
        const text = this.fit(this.footerNote, this.contentWidth, 8, 'bold');
        const w = this.measure(text, 8, 'bold');
        ops.push(
          this.textOp(
            text,
            this.margin + Math.max(0, (this.contentWidth - w) / 2),
            y + 20,
            8,
            'bold',
            COLORS.ink,
          ),
        );
      }
      if (this.footerText)
        ops.push(
          this.textOp(
            this.fit(this.footerText, this.contentWidth - 70, 7.5, 'regular'),
            this.margin,
            y,
            7.5,
            'regular',
            COLORS.muted,
          ),
        );
      ops.push(
        this.textOp(
          label,
          PAGE_W - this.margin - this.measure(label, 7.5, 'regular'),
          y,
          7.5,
          'regular',
          COLORS.muted,
        ),
      );
    });

    const objects: string[] = [];
    const pageIds: number[] = [];
    // 1 catalog, 2 pages, 3 info, then the fonts; pages follow (page, content pairs).
    const fonts = Object.values(FONTS);
    const fontBase = 4;
    const pageBase = fontBase + fonts.length;
    this.pages.forEach((_, i) => pageIds.push(pageBase + i * 2));
    const imageBase = pageBase + this.pages.length * 2;
    const xobjects = this.images.length
      ? ` /XObject << ${this.images.map((_, k) => `/Im${k + 1} ${imageBase + k} 0 R`).join(' ')} >>`
      : '';
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${total} >>`;
    fonts.forEach((f, i) => {
      objects[fontBase + i] =
        `<< /Type /Font /Subtype /Type1 /BaseFont /${f.base} /Encoding /WinAnsiEncoding >>`;
    });
    const fontRefs = fonts
      .map((f, i) => `/${f.ref} ${fontBase + i} 0 R`)
      .join(' ');
    const now = new Date();
    const stamp = `D:${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
    objects[3] = `<< /Producer (${this.encode('Ayuva')}) /Title (${this.encode(this.opts.title ?? 'Ayuva document')}) /CreationDate (${stamp}) >>`;

    const streams: Buffer[] = [];
    this.pages.forEach((ops, i) => {
      const pageId = pageBase + i * 2;
      const contentId = pageId + 1;
      objects[pageId] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /Font << ${fontRefs} >>${xobjects} >> /Contents ${contentId} 0 R >>`;
      streams[contentId] = Buffer.from(ops.join('\n'), 'latin1');
    });

    const chunks: Buffer[] = [];
    let offset = 0;
    const push = (b: Buffer) => {
      chunks.push(b);
      offset += b.length;
    };
    push(Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1'));
    const count = imageBase + this.images.length;
    const offsets: number[] = [];
    for (let id = 1; id < count; id++) {
      offsets[id] = offset;
      const img = this.images[id - imageBase];
      if (img) {
        const cs =
          img.components === 1
            ? '/DeviceGray'
            : img.components === 4
              ? '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]'
              : '/DeviceRGB';
        push(
          Buffer.from(
            `${id} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /${img.flate ? 'FlateDecode' : 'DCTDecode'} /Length ${img.data.length} >>\nstream\n`,
            'latin1',
          ),
        );
        push(img.data);
        push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
      } else if (streams[id]) {
        push(
          Buffer.from(
            `${id} 0 obj\n<< /Length ${streams[id].length} >>\nstream\n`,
            'latin1',
          ),
        );
        push(streams[id]);
        push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
      } else {
        push(Buffer.from(`${id} 0 obj\n${objects[id]}\nendobj\n`, 'latin1'));
      }
    }
    const xrefAt = offset;
    let xref = `xref\n0 ${count}\n0000000000 65535 f\r\n`;
    for (let id = 1; id < count; id++)
      xref += `${String(offsets[id]).padStart(10, '0')} 00000 n\r\n`;
    xref += `trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
    push(Buffer.from(xref, 'latin1'));
    return Buffer.concat(chunks);
  }

  // ── internals ─────────────────────────────────────────────────────────────

  private newPage() {
    this.pages.push([]);
    this.y = this.margin;
  }

  private ensure(h: number) {
    if (this.y + h > PAGE_H - this.margin - 24) this.newPage();
  }

  private raw(op: string) {
    this.pages[this.pages.length - 1].push(op);
  }

  private rect(x: number, y: number, w: number, h: number, color: Rgb) {
    this.raw(`${rgb(color)} rg ${n(x)} ${n(y)} ${n(w)} ${n(h)} re f`);
  }

  private line(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: Rgb,
    width: number,
  ) {
    this.lineOn(
      this.pages[this.pages.length - 1],
      x1,
      y1,
      x2,
      y2,
      color,
      width,
    );
  }

  private lineOn(
    ops: string[],
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: Rgb,
    width: number,
  ) {
    ops.push(
      `${rgb(color)} RG ${n(width)} w ${n(x1)} ${n(y1)} m ${n(x2)} ${n(y2)} l S`,
    );
  }

  private textOp(
    text: string,
    x: number,
    y: number,
    size: number,
    font: FontKey,
    color: Rgb,
  ) {
    return `BT /${FONTS[font].ref} ${n(size)} Tf ${rgb(color)} rg ${n(x)} ${n(y)} Td (${this.encode(text)}) Tj ET`;
  }

  /** Text width in points. */
  measure(text: string, size: number, font: FontKey): number {
    const table = FONTS[font].widths;
    if (!table)
      return ([...normalise(text)].length * COURIER_WIDTH * size) / 1000;
    let w = 0;
    for (const ch of normalise(text)) {
      const code = ch.charCodeAt(0);
      if (code >= 32 && code <= 126) w += table[code - 32];
      else w += WIN_ANSI[ch]?.[1] ?? 556;
    }
    return (w * size) / 1000;
  }

  /** Greedy word wrap; words longer than a line are broken by character. */
  wrap(text: string, width: number, size: number, font: FontKey): string[] {
    const words = normalise(text).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [''];
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (this.measure(candidate, size, font) <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      if (this.measure(word, size, font) <= width) {
        current = word;
      } else {
        let chunk = '';
        for (const ch of word) {
          if (this.measure(chunk + ch, size, font) > width && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else chunk += ch;
        }
        current = chunk;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  private fit(
    text: string,
    width: number,
    size: number,
    font: FontKey,
  ): string {
    if (this.measure(text, size, font) <= width) return text;
    let t = text;
    while (t.length > 1 && this.measure(`${t}...`, size, font) > width)
      t = t.slice(0, -1);
    return `${t}...`;
  }

  /** PDF literal-string body in WinAnsi bytes, with delimiters escaped. */
  private encode(text: string): string {
    let out = '';
    for (const ch of normalise(text)) {
      let code = ch.charCodeAt(0);
      if (WIN_ANSI[ch]) code = WIN_ANSI[ch][0];
      else if (code > 255 || (code < 32 && code !== 9)) code = 0x3f; // '?'
      if (code === 0x28 || code === 0x29 || code === 0x5c)
        out += `\\${String.fromCharCode(code)}`;
      else if (code < 32 || code > 126)
        out += `\\${code.toString(8).padStart(3, '0')}`;
      else out += String.fromCharCode(code);
    }
    return out;
  }
}

function normalise(text: string): string {
  let t = String(text ?? '')
    .normalize('NFC')
    .replace(/\t/g, '  ');
  for (const [from, to] of Object.entries(REWRITE)) t = t.split(from).join(to);
  return t;
}

function n(v: number): string {
  return Number(v.toFixed(2)).toString();
}

function rgb(c: Rgb): string {
  return c.map((v) => n(v)).join(' ');
}

function pad(v: number): string {
  return String(v).padStart(2, '0');
}
