import { Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { refusal, serviceUse } from '../../common/observability/service-use';

const API = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 15_000;

export interface RazorpayPayment {
  id: string;
  order_id: string | null;
  /** In paise. */
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  method?: string;
}

export interface RazorpayRefund {
  id: string;
  payment_id: string;
  /** In paise. */
  amount: number;
  status: 'pending' | 'processed' | 'failed';
  // An empty list, not an object, when there are none.
  notes?: Record<string, string> | unknown[];
}

export class RazorpayError extends Error {
  constructor(
    message: string,
    /** True when Razorpay said no. False when it may have gone through anyway. */
    readonly refused: boolean,
  ) {
    super(message);
  }
}

export const toPaise = (rupees: number) => Math.round(rupees * 100);

function signedBy(secret: string, body: string | Buffer, signature: string) {
  const expected = Buffer.from(
    createHmac('sha256', secret).update(body).digest('hex'),
  );
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The few Razorpay calls AYUVA makes. Knows nothing about bookings. */
@Injectable()
export class RazorpayClient {
  get keyId(): string {
    return process.env.RAZORPAY_KEY_ID?.trim() ?? '';
  }

  private get keySecret(): string {
    return process.env.RAZORPAY_KEY_SECRET?.trim() ?? '';
  }

  private get webhookSecret(): string {
    return process.env.RAZORPAY_WEBHOOK_SECRET?.trim() ?? '';
  }

  /** Without the webhook, payments and refunds would go unnoticed, so all three are needed. */
  get live(): boolean {
    return !!(this.keyId && this.keySecret && this.webhookSecret);
  }

  createOrder(o: {
    amount: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<{ id: string }> {
    return this.call('POST', '/orders', {
      ...o,
      amount: toPaise(o.amount),
      payment: {
        capture: 'automatic',
        capture_options: {
          automatic_expiry_period: 30,
          manual_expiry_period: 7200,
          refund_speed: 'normal',
        },
      },
    });
  }

  payment(id: string): Promise<RazorpayPayment> {
    return this.call('GET', `/payments/${encodeURIComponent(id)}`);
  }

  async orderPayments(orderId: string): Promise<RazorpayPayment[]> {
    const { items } = await this.call<{ items: RazorpayPayment[] }>(
      'GET',
      `/orders/${encodeURIComponent(orderId)}/payments`,
    );
    return items;
  }

  /** The same key and amount can be sent again safely: it stays one refund. */
  refund(
    paymentId: string,
    amount: number,
    key: string,
  ): Promise<RazorpayRefund> {
    return this.call(
      'POST',
      `/payments/${encodeURIComponent(paymentId)}/refund`,
      { amount: toPaise(amount), speed: 'normal', notes: { ayuvaRefund: key } },
      { 'X-Refund-Idempotency': key },
    );
  }

  async paymentRefunds(paymentId: string): Promise<RazorpayRefund[]> {
    const { items } = await this.call<{ items: RazorpayRefund[] }>(
      'GET',
      `/payments/${encodeURIComponent(paymentId)}/refunds?count=100`,
    );
    return items;
  }

  /** What the app hands over after paying. `orderId` must be the one we stored. */
  checkoutSigned(orderId: string, paymentId: string, signature: string) {
    return (
      !!this.keySecret &&
      signedBy(this.keySecret, `${orderId}|${paymentId}`, signature)
    );
  }

  /** `raw` is the body exactly as it arrived. */
  webhookSigned(raw: Buffer, signature: string) {
    return !!this.webhookSecret && signedBy(this.webhookSecret, raw, signature);
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    try {
      const res = await fetch(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        const why = serviceUse.failed('payments', await refusal(res));
        // 409: the same request is still running. 429 and 5xx: ask again later.
        throw new RazorpayError(
          why,
          res.status < 500 && res.status !== 409 && res.status !== 429,
        );
      }
      const data = (await res.json()) as T;
      serviceUse.ok('payments');
      return data;
    } catch (err) {
      if (err instanceof RazorpayError) throw err;
      throw new RazorpayError(
        serviceUse.failed('payments', (err as Error).message),
        false,
      );
    }
  }
}
