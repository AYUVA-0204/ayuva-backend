import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LastUse } from '../../common/observability/service-use';
import { describeServices, type ServiceKey } from './outside-services';

const NEVER: LastUse = { okAt: null, failedAt: null, error: null };

const one = (
  key: ServiceKey,
  env: Record<string, string> = {},
  live: Partial<Record<ServiceKey, boolean>> = {},
  last: LastUse = NEVER,
) => describeServices(env, live, () => last).find((s) => s.key === key)!;

describe('describeServices', () => {
  it('goes by what the sender says, not by one key being set', () => {
    const half = { WHATSAPP_CLOUD_TOKEN: 'secret-token' };
    expect(one('whatsapp', half, { whatsapp: false })).toMatchObject({
      state: 'off',
      via: null,
      missing: {
        option: 'Meta Cloud API',
        names: ['WHATSAPP_CLOUD_PHONE_NUMBER_ID'],
      },
    });

    const both = { ...half, WHATSAPP_CLOUD_PHONE_NUMBER_ID: '1' };
    expect(one('whatsapp', both, { whatsapp: true })).toMatchObject({
      state: 'on',
      via: 'Meta Cloud API',
      missing: null,
    });
  });

  it('names the option in use, Meta before Twilio', () => {
    const twilio = {
      TWILIO_ACCOUNT_SID: 'a',
      TWILIO_AUTH_TOKEN: 'b',
      TWILIO_WHATSAPP_FROM: 'c',
    };
    expect(one('whatsapp', twilio, { whatsapp: true }).via).toBe('Twilio');
    expect(
      one(
        'whatsapp',
        {
          ...twilio,
          WHATSAPP_CLOUD_TOKEN: 'd',
          WHATSAPP_CLOUD_PHONE_NUMBER_ID: 'e',
        },
        { whatsapp: true },
      ).via,
    ).toBe('Meta Cloud API');
  });

  it('says so when the service turns messages down', () => {
    const last = { ...NEVER, failedAt: new Date(), error: 'HTTP 401' };
    const env = { SENDGRID_API_KEY: 'x' };
    expect(one('email', env, { email: true }, last)).toMatchObject({
      state: 'failing',
      lastUse: [{ error: 'HTTP 401' }],
    });
    // Without keys nothing is sent, so there is nothing to report.
    expect(one('email', {}, { email: false }, last)).toMatchObject({
      state: 'off',
      lastUse: [],
    });
  });

  it('needs all three Razorpay settings before online payments are on', () => {
    const keys = { RAZORPAY_KEY_ID: 'a', RAZORPAY_KEY_SECRET: 'b' };
    expect(one('payments', keys)).toMatchObject({
      state: 'off',
      missing: { names: ['RAZORPAY_WEBHOOK_SECRET'] },
    });
    expect(
      one('payments', { ...keys, RAZORPAY_WEBHOOK_SECRET: 'c' }),
    ).toMatchObject({ state: 'on', via: 'Razorpay' });
  });

  it('counts a localhost address as missing', () => {
    expect(one('links', { FRONTEND_URL: 'http://localhost:3000' }).state).toBe(
      'off',
    );
    expect(one('links', { FRONTEND_URL: 'https://x.example' }).state).toBe(
      'on',
    );
  });

  it('never gives out a value', () => {
    const env = Object.fromEntries(
      describeServices({}, {}, () => NEVER)
        .flatMap((s) => s.options.flatMap((o) => o.variables))
        .map((v) => [v.name, `value-of-${v.name}`]),
    );
    const sent = JSON.stringify(describeServices(env, {}, () => NEVER));
    expect(sent).not.toContain('value-of-');
    expect(sent).toContain('"set":true');
  });

  it('lists the same settings as .env.example', () => {
    const example = readFileSync(
      join(__dirname, '../../../.env.example'),
      'utf8',
    );
    const missing = describeServices({}, {}, () => NEVER)
      .filter((s) => s.state !== 'not_built')
      .flatMap((s) => s.options.flatMap((o) => o.variables))
      .filter((v) => !new RegExp(`^${v.name}=`, 'm').test(example));
    expect(missing).toEqual([]);
  });
});
