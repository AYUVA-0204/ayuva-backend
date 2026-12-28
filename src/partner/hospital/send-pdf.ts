import type { Response } from 'express';

/** Shows a PDF in the browser; patient documents are never cached. */
export function sendPdf(
  res: Response,
  { buffer, fileName }: { buffer: Buffer; fileName: string },
) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${fileName.replace(/["\r\n]/g, '')}"`,
  );
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
}
