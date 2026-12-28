import { CodeKind, openCode, sealCode } from './sealed-code';

/**
 * The QR on the patient's Emergency Card. It doesn't expire, because it has to
 * work when the patient can't speak or unlock their phone. Only a hospital's
 * emergency department can open it, each opening is shown to the patient, and
 * making a new card (a higher `v`) ends every older one.
 */
const CARD: CodeKind = { prefix: 'AYE1.', purpose: 'ayuva-emergency-card' };

export interface EmergencyCard {
  uid: string;
  v: number;
}

export const sealCard = (card: EmergencyCard, secret: string) =>
  sealCode(CARD, card, secret);

export function openCard(code: string, secret: string): EmergencyCard | null {
  const r = openCode(CARD, code, secret);
  if (!r.ok) return null;
  const card = r.data as Partial<EmergencyCard> | null;
  return typeof card?.uid === 'string' && typeof card.v === 'number'
    ? { uid: card.uid, v: card.v }
    : null;
}
