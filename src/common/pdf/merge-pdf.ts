import { BadRequestException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 36;

/** PDFs and photos, in order, as one PDF. Photos are scaled to fit an A4 page. */
export async function mergePdf(
  parts: { buffer: Buffer; mime: string }[],
): Promise<Buffer> {
  const out = await PDFDocument.create();
  for (const p of parts) {
    if (p.mime === 'application/pdf') {
      const doc = await PDFDocument.load(p.buffer, {
        ignoreEncryption: true,
      }).catch(() => {
        throw new BadRequestException(
          'One of the attached PDFs can’t be read. Remove it and try again',
        );
      });
      for (const page of await out.copyPages(doc, doc.getPageIndices()))
        out.addPage(page);
      continue;
    }
    const image =
      p.mime === 'image/png'
        ? await out.embedPng(p.buffer)
        : await out.embedJpg(p.buffer);
    const { width, height } = image.scaleToFit(
      A4[0] - 2 * MARGIN,
      A4[1] - 2 * MARGIN,
    );
    out.addPage(A4).drawImage(image, {
      x: (A4[0] - width) / 2,
      y: A4[1] - MARGIN - height,
      width,
      height,
    });
  }
  return Buffer.from(await out.save());
}
