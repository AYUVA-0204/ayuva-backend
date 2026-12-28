/** Outside services this server sends through. */
export type OutsideService =
  'push' | 'push_ios' | 'whatsapp' | 'sms' | 'email' | 'ai' | 'payments';

export interface LastUse {
  /** When the service last accepted something from this server. */
  okAt: Date | null;
  failedAt: Date | null;
  /** What the service said, while its latest answer is a failure. */
  error: string | null;
}

const NEVER: LastUse = { okAt: null, failedAt: null, error: null };

/**
 * Services repeat things back when they refuse a message: the recipient, or the
 * key that was wrong. None of that may reach a log or a screen.
 */
function withoutPrivateParts(text: string): string {
  return text
    .replace(/[^\s<>"'(),:]+@[^\s<>"'(),:]+/g, '(address)')
    .replace(/[\w-]{32,}/g, '(hidden)')
    .replace(/\+\d[\d\s-]{6,}|\b\d{10,15}\b/g, '(number)')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/**
 * How the last call to each outside service went, since this server started.
 * Keys being set and messages going out are different things; this tells them
 * apart.
 */
export class ServiceUse {
  private readonly last = new Map<OutsideService, LastUse>();

  ok(service: OutsideService): void {
    this.last.set(service, {
      ...this.get(service),
      okAt: new Date(),
      error: null,
    });
  }

  /** Returns the reason as it may be shown and logged. */
  failed(service: OutsideService, why: string): string {
    const error = withoutPrivateParts(why) || 'No reason given';
    this.last.set(service, {
      ...this.get(service),
      failedAt: new Date(),
      error,
    });
    return error;
  }

  get(service: OutsideService): LastUse {
    return this.last.get(service) ?? NEVER;
  }
}

export const serviceUse = new ServiceUse();

/** Why a service turned a request down: "HTTP 401: Invalid OAuth access token". */
export async function refusal(res: Response): Promise<string> {
  let said: string | undefined;
  try {
    const body = (await res.json()) as {
      message?: string;
      error?: { message?: string };
      errors?: { message?: string }[];
    } | null;
    said = body?.error?.message ?? body?.errors?.[0]?.message ?? body?.message;
  } catch {
    // The status alone has to do.
  }
  return `HTTP ${res.status}${said ? `: ${said}` : ''}`;
}
