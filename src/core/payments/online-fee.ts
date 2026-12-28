import type { Appointment } from '../appointments/schemas/appointment.schema';
import {
  type Provider,
  ProviderCategory,
} from '../providers/schemas/provider.schema';

/**
 * What a patient can pay online for a visit, in rupees, or null when it's paid
 * on site. The server doesn't hold the price of a test picked in the app.
 */
export function onlineFee(
  visit: Pick<Appointment, 'fee' | 'consultMode' | 'reason'>,
  provider: Pick<Provider, 'type' | 'consultationFee' | 'videoConsultFee'>,
): number | null {
  if (provider.type === ProviderCategory.DIAGNOSTIC || visit.reason)
    return null;
  const fee =
    visit.fee ??
    (visit.consultMode === 'video'
      ? (provider.videoConsultFee ?? provider.consultationFee)
      : provider.consultationFee) ??
    0;
  const amount = Math.round(fee * 100) / 100;
  // Razorpay's smallest payment is ₹1.
  return amount >= 1 ? amount : null;
}
