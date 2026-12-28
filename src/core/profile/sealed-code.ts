import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

/**
 * Data in a QR code only this server can read or make: AES-256-GCM under a
 * key of its own per purpose, so one kind of code never opens as another.
 */
export interface CodeKind {
  prefix: string;
  purpose: string;
}

const keyFor = (kind: CodeKind, secret: string) =>
  createHash('sha256').update(`${kind.purpose}:${secret}`).digest();

export function sealCode(kind: CodeKind, data: object, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(kind, secret), iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
  ]);
  return (
    kind.prefix +
    Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
  );
}

export function openCode(
  kind: CodeKind,
  code: string,
  secret: string,
):
  | { ok: true; data: unknown }
  | { ok: false; reason: 'malformed' | 'tampered' } {
  const raw = (code ?? '').trim();
  if (!raw.startsWith(kind.prefix)) return { ok: false, reason: 'malformed' };
  const buf = Buffer.from(raw.slice(kind.prefix.length), 'base64url');
  if (buf.length < 12 + 16 + 2) return { ok: false, reason: 'malformed' };
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      keyFor(kind, secret),
      buf.subarray(0, 12),
    );
    decipher.setAuthTag(buf.subarray(12, 28));
    const text = Buffer.concat([
      decipher.update(buf.subarray(28)),
      decipher.final(),
    ]).toString('utf8');
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, reason: 'tampered' };
  }
}
