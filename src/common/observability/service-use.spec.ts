import { refusal, ServiceUse } from './service-use';

const response = (status: number, body?: unknown) =>
  ({
    status,
    json: () =>
      body === undefined
        ? Promise.reject(new SyntaxError('no body'))
        : Promise.resolve(body),
  }) as unknown as Response;

describe('ServiceUse', () => {
  it('keeps the error only while the latest try is a failure', () => {
    const use = new ServiceUse();
    expect(use.get('sms')).toEqual({
      okAt: null,
      failedAt: null,
      error: null,
    });

    use.failed('sms', 'HTTP 401');
    expect(use.get('sms').error).toBe('HTTP 401');
    expect(use.get('whatsapp').error).toBeNull();

    use.ok('sms');
    expect(use.get('sms').error).toBeNull();
    expect(use.get('sms').failedAt).toBeInstanceOf(Date);
    expect(use.get('sms').okAt).toBeInstanceOf(Date);
  });

  it('never repeats a recipient or a key', () => {
    const use = new ServiceUse();
    const token = 'EAAG'.padEnd(180, 'x');
    const said = [
      use.failed('sms', 'The number +91 98765 43210 is unverified'),
      use.failed('sms', 'To 919876543210 is not a mobile number'),
      use.failed('email', 'You can only send to asha.rao@example.com'),
      use.failed('whatsapp', `Malformed access token ${token}`),
    ].join(' | ');
    expect(said).not.toMatch(/98765|asha|example\.com|EAAG/);
    expect(said).toContain('Malformed access token (hidden)');
  });

  it('keeps what tells you what to fix', () => {
    const use = new ServiceUse();
    expect(use.failed('ai', '404 model: claude-sonnet-4-20250514')).toBe(
      '404 model: claude-sonnet-4-20250514',
    );
    expect(use.failed('push', '')).toBe('No reason given');
  });
});

describe('refusal', () => {
  it.each([
    [
      'Meta',
      { error: { message: '(#132001) Template name does not exist' } },
      'HTTP 400: (#132001) Template name does not exist',
    ],
    [
      'Twilio',
      { code: 20003, message: 'Authenticate' },
      'HTTP 400: Authenticate',
    ],
    [
      'SendGrid',
      { errors: [{ message: 'The from address is not verified' }] },
      'HTTP 400: The from address is not verified',
    ],
    ['a service that gives no reason', {}, 'HTTP 400'],
    ['a page that is not JSON', undefined, 'HTTP 400'],
  ])('reads the reason from %s', async (_who, body, expected) => {
    expect(await refusal(response(400, body))).toBe(expected);
  });
});
