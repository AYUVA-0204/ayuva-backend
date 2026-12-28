/** ISO country, from what the account knows; null when nothing says. */
export function regionOf(p: {
  country?: string | null;
  phone?: string | null;
  timezone?: string | null;
  address?: string | null;
}): string | null {
  const country = p.country?.trim().toUpperCase();
  if (country === 'UK') return 'GB';
  if (country && /^[A-Z]{2}$/.test(country)) return country;
  const phone = p.phone?.replace(/[^\d+]/g, '') ?? '';
  if (/^(?:\+|00)91/.test(phone) || /^0?[6-9]\d{9}$/.test(phone)) return 'IN';
  if (/^(?:\+|00)44/.test(phone)) return 'GB';
  if (/^(?:\+|00)971/.test(phone)) return 'AE';
  const tz = p.timezone ?? '';
  if (/^Asia\/(?:Kolkata|Calcutta)$/.test(tz)) return 'IN';
  if (tz === 'Europe/London') return 'GB';
  if (tz === 'Asia/Dubai') return 'AE';
  const at = p.address ?? '';
  if (/\b(?:india|bengaluru|bangalore)\b/i.test(at)) return 'IN';
  if (/\b(?:united kingdom|england|london)\b/i.test(at)) return 'GB';
  if (/\b(?:u\.?a\.?e|united arab emirates|dubai|abu dhabi)\b/i.test(at))
    return 'AE';
  return null;
}
