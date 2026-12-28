import { CodeKind, openCode, sealCode } from './sealed-code';

/**
 * The patient's registration QR: name, time zone and emergency contact,
 * sealed with AES-256-GCM (encrypted and tamper-evident) under a server key,
 * valid for 10 minutes. Only an AYUVA partner signed in to the Partner Portal
 * can open it (the server does, on scan); the QR itself reveals nothing.
 */

export const INTAKE_PREFIX = 'AYV1.';
export const INTAKE_TTL_MS = 10 * 60_000;

export interface IntakePayload {
  uid: string;
  name: string;
  tz: string | null;
  ec: { name: string; phone: string } | null;
  /** Expiry, epoch ms. */
  exp: number;
}

const INTAKE: CodeKind = { prefix: INTAKE_PREFIX, purpose: 'ayuva-intake-qr' };

export const sealIntake = (payload: IntakePayload, secret: string) =>
  sealCode(INTAKE, payload, secret);

export type OpenResult =
  | { ok: true; payload: IntakePayload }
  | { ok: false; reason: 'malformed' | 'tampered' | 'expired' };

export function openIntake(
  code: string,
  secret: string,
  now = Date.now(),
): OpenResult {
  const r = openCode(INTAKE, code, secret);
  if (!r.ok) return r;
  const payload = r.data as IntakePayload | null;
  if (!payload?.uid || typeof payload.exp !== 'number')
    return { ok: false, reason: 'malformed' };
  if (payload.exp < now) return { ok: false, reason: 'expired' };
  return { ok: true, payload };
}

/** An IANA zone the runtime knows, or null. */
export function validZone(tz: string | undefined | null): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}
