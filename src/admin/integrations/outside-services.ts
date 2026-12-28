import type {
  LastUse,
  OutsideService,
} from '../../common/observability/service-use';

/**
 * Every outside service this server can use, with the exact settings it reads.
 * The Integrations page and its copyable .env list are drawn from this, so a
 * setting added to the code belongs here too.
 */

export type ServiceKey =
  | 'push'
  | 'whatsapp'
  | 'sms'
  | 'email'
  | 'links'
  | 'payments'
  | 'ai'
  | 'video'
  | 'google';

export type ServiceState =
  /** Really in use, and the last thing sent was accepted (or nothing was sent yet). */
  | 'on'
  /** Really in use, but the service turned the last thing down. */
  | 'failing'
  | 'off'
  /** The platform has no code for it, so its keys do nothing. */
  | 'not_built';

interface Variable {
  name: string;
  /** What goes in it, and where to find it. */
  hint: string;
  /** Can be left out. `fallback` is what the server then uses. */
  optional?: true;
  fallback?: string;
}

interface Entry {
  key: ServiceKey;
  name: string;
  use: string;
  /** What happens while it is off. */
  without: string;
  /** Ways to set it up, in the order the server prefers them. One is enough. */
  options: { label: string; variables: Variable[] }[];
  /** What has to be done outside this server. */
  steps: string[];
  uses?: { service: OutsideService; label?: string }[];
  notBuilt?: true;
}

const TWILIO: Variable[] = [
  { name: 'TWILIO_ACCOUNT_SID', hint: 'Twilio Console, Account Info' },
  { name: 'TWILIO_AUTH_TOKEN', hint: 'Twilio Console, Account Info' },
];

const MAIL_FROM: Variable = {
  name: 'MAIL_FROM',
  hint: 'The sender address, on a domain you have verified with the provider',
  optional: true,
  fallback: 'noreply@ayuva.com',
};

const CATALOG: Entry[] = [
  {
    key: 'push',
    name: 'Push notifications',
    use: 'Reminders, new results and support replies on the patient’s phone',
    without: 'Phones get no alerts. The server only writes them to its log.',
    options: [
      {
        label: 'Firebase',
        variables: [
          {
            name: 'FCM_PROJECT_ID',
            hint: '"project_id" in the service account file',
          },
          {
            name: 'FCM_CLIENT_EMAIL',
            hint: '"client_email" in the same file',
          },
          {
            name: 'FCM_PRIVATE_KEY',
            hint: '"private_key" in the same file: all of it on one line, \\n included',
          },
          {
            name: 'EXPO_ACCESS_TOKEN',
            hint: 'iPhones only, and only if “Enhanced security for push” is on in Expo',
            optional: true,
          },
        ],
      },
    ],
    steps: [
      'Get the file from the Firebase console: Project settings, Service accounts, Generate new private key.',
      'Use the Firebase project the app was built with (the one in its google-services.json). Any other project needs a new app build.',
      'iPhone alerts go through Expo: add the Apple push key to the app’s Expo project.',
      'With the three keys in, remove FCM_LOG_ONLY. The server then refuses to start if one of them goes missing.',
    ],
    uses: [
      { service: 'push', label: 'Android' },
      { service: 'push_ios', label: 'iPhone' },
    ],
  },
  {
    key: 'whatsapp',
    name: 'WhatsApp',
    use: 'Report and receipt links, prescription notices, staff alerts and supplier orders',
    without: 'No message leaves. The server only writes a line to its log.',
    options: [
      {
        label: 'Meta Cloud API',
        variables: [
          {
            name: 'WHATSAPP_CLOUD_PHONE_NUMBER_ID',
            hint: 'The ID of the sending number, not the number itself: Meta for Developers, your app, WhatsApp, API Setup',
          },
          {
            name: 'WHATSAPP_CLOUD_TOKEN',
            hint: 'A permanent token of a system user. The one on the API Setup page is temporary',
          },
          {
            name: 'WHATSAPP_TEMPLATE_REPORT',
            hint: 'Name of the approved template for report links',
            optional: true,
            fallback: 'ayuva_report_ready',
          },
          {
            name: 'WHATSAPP_TEMPLATE_NOTICE',
            hint: 'Name of the approved template for everything else',
            optional: true,
            fallback: 'ayuva_notice',
          },
          {
            name: 'WHATSAPP_TEMPLATE_LANGUAGE',
            hint: 'Language code both templates were approved in',
            optional: true,
            fallback: 'en',
          },
          {
            name: 'WHATSAPP_CLOUD_API_VERSION',
            hint: 'Version of Meta’s API',
            optional: true,
            fallback: 'v23.0',
          },
        ],
      },
      {
        label: 'Twilio',
        variables: [
          ...TWILIO,
          {
            name: 'TWILIO_WHATSAPP_FROM',
            hint: 'The sending number, as whatsapp:+14155238886',
          },
          {
            name: 'TWILIO_WHATSAPP_CONTENT_SID',
            hint: 'The approved template, with one variable for the link. Without it, messages only reach people who wrote to this number in the last 24 hours',
            optional: true,
          },
        ],
      },
    ],
    steps: [
      'Have Meta approve ayuva_report_ready: a general text with no names, and one URL button to <portal address>/v/{{1}}.',
      'Have Meta approve ayuva_notice: a text with one variable and words on both sides of it, such as “AYUVA: {{1}} Thank you.” Meta turns down a text that starts or ends with a variable.',
    ],
    uses: [{ service: 'whatsapp' }],
  },
  {
    key: 'sms',
    name: 'SMS',
    use: 'Reminders, prescription notices, staff alerts and the codes that open report links',
    without: 'No text leaves. The server only writes a line to its log.',
    options: [
      {
        label: 'Twilio',
        variables: [
          ...TWILIO,
          {
            name: 'SMS_FROM',
            hint: 'The sending number or approved sender ID',
          },
        ],
      },
    ],
    steps: [
      'For Indian numbers, register the company and its sender ID on a DLT platform first.',
    ],
    uses: [{ service: 'sms' }],
  },
  {
    key: 'email',
    name: 'Email',
    use: 'Password resets, staff invitations, receipts, report links and staff alerts',
    without: 'No email leaves. The server only writes a line to its log.',
    options: [
      {
        label: 'SendGrid',
        variables: [
          {
            name: 'SENDGRID_API_KEY',
            hint: 'SendGrid, Settings, API Keys, with Mail Send access',
          },
          MAIL_FROM,
        ],
      },
      {
        label: 'Resend',
        variables: [
          { name: 'RESEND_API_KEY', hint: 'Resend, API Keys' },
          MAIL_FROM,
        ],
      },
    ],
    steps: ['Verify the sending domain with the provider.'],
    uses: [{ service: 'email' }],
  },
  {
    key: 'links',
    name: 'Links in messages',
    use: 'Where the links in WhatsApp, SMS and email open',
    without: 'The links don’t open.',
    options: [
      {
        label: 'Addresses',
        variables: [
          {
            name: 'FRONTEND_URL',
            hint: 'The web portal’s address, starting with https:// and without a slash at the end',
          },
          {
            name: 'PATIENT_APP_URL',
            hint: 'The page a prescription notice opens, such as the app’s download page',
            optional: true,
          },
        ],
      },
    ],
    steps: [],
  },
  {
    key: 'payments',
    name: 'Online payments',
    use: 'Paying the consultation fee in the app, and refunding it',
    without: 'Patients pay at the clinic. Payments and refunds are only recorded.',
    uses: [{ service: 'payments' }],
    options: [
      {
        label: 'Razorpay',
        variables: [
          {
            name: 'RAZORPAY_KEY_ID',
            hint: 'Razorpay Dashboard, Account & Settings, API Keys',
          },
          {
            name: 'RAZORPAY_KEY_SECRET',
            hint: 'Shown once, when the key is created',
          },
          {
            name: 'RAZORPAY_WEBHOOK_SECRET',
            hint: 'You choose it when you add the webhook in Razorpay',
          },
        ],
      },
    ],
    steps: [
      'In Razorpay, add a webhook to this server’s address followed by /api/v1/payments/razorpay/webhook, with the events payment.captured, refund.created, refund.processed and refund.failed.',
      'Keys that start with rzp_test_ take no real money. Swap all three for live ones at launch.',
      'Paying hospitals their share is not automatic yet: it is recorded on the Finance page.',
    ],
  },
  {
    key: 'ai',
    name: 'AI answers',
    use: 'The assistant’s replies and symptom guidance in the app',
    without: 'Built-in rules answer instead.',
    options: [
      {
        label: 'Anthropic',
        variables: [
          { name: 'ANTHROPIC_API_KEY', hint: 'Claude Console, API keys' },
          {
            name: 'ANTHROPIC_MODEL',
            hint: 'The model to use. The one built into the server has been retired',
          },
        ],
      },
    ],
    steps: [],
    uses: [{ service: 'ai' }],
  },
  {
    key: 'video',
    name: 'Video call relay',
    use: 'Video consultations when two networks can’t reach each other directly',
    without:
      'Calls still work on most networks, but fail on some mobile and office ones.',
    options: [
      {
        label: 'TURN server',
        variables: [
          {
            name: 'TELECONSULT_TURN_URLS',
            hint: 'One or more addresses from the TURN provider, separated by commas',
          },
          {
            name: 'TELECONSULT_TURN_USERNAME',
            hint: 'From the TURN provider',
          },
          {
            name: 'TELECONSULT_TURN_CREDENTIAL',
            hint: 'From the TURN provider',
          },
          {
            name: 'TELECONSULT_STUN_URLS',
            hint: 'Only to use your own STUN server',
            optional: true,
            fallback: 'stun:stun.l.google.com:19302',
          },
        ],
      },
    ],
    steps: [],
  },
  {
    key: 'google',
    name: 'Google sign-in',
    use: '“Continue with Google” in the app',
    without: 'The Google button gives an error.',
    options: [
      {
        label: 'Google Cloud',
        variables: [
          {
            name: 'GOOGLE_WEB_CLIENT_ID',
            hint: 'Google Cloud, Credentials, OAuth client of type Web',
          },
          {
            name: 'GOOGLE_ANDROID_CLIENT_ID',
            hint: 'The OAuth client of type Android',
            optional: true,
          },
          {
            name: 'GOOGLE_IOS_CLIENT_ID',
            hint: 'The OAuth client of type iOS',
            optional: true,
          },
        ],
      },
    ],
    steps: [],
  },
];

export interface ServiceView {
  key: ServiceKey;
  name: string;
  use: string;
  without: string;
  state: ServiceState;
  /** Which of the options is in use. */
  via: string | null;
  /** The shortest way to switch it on: what is still missing, and for which option. */
  missing: { option: string; names: string[] } | null;
  options: { label: string; variables: (Variable & { set: boolean })[] }[];
  steps: string[];
  lastUse: ({ label: string | null } & LastUse)[];
}

/**
 * What the Integrations page shows. `live` is what each sender says about
 * itself; services without a sender count as on once their settings are in.
 * Only names leave here, never a value.
 */
export function describeServices(
  env: Record<string, string | undefined>,
  live: Partial<Record<ServiceKey, boolean>>,
  lastUse: (service: OutsideService) => LastUse,
): ServiceView[] {
  // A test address copied from .env.example is as good as missing.
  const isSet = (name: string) =>
    !!env[name]?.trim() && !/\/\/(localhost|127\.)/.test(env[name]);

  return CATALOG.map(({ uses = [], notBuilt, options, ...entry }) => {
    const gaps = options.map((o) => ({
      option: o.label,
      names: o.variables
        .filter((v) => !v.optional && !isSet(v.name))
        .map((v) => v.name),
    }));
    const complete = gaps.find((g) => !g.names.length);
    const on = live[entry.key] ?? !!complete;
    const used = uses.map((u) => ({
      label: u.label ?? null,
      ...lastUse(u.service),
    }));
    const nearest = gaps.reduce((a, b) =>
      b.names.length < a.names.length ? b : a,
    );

    return {
      ...entry,
      state: notBuilt
        ? 'not_built'
        : !on
          ? 'off'
          : used.some((u) => u.error)
            ? 'failing'
            : 'on',
      via: on && !notBuilt ? (complete ?? nearest).option : null,
      missing: notBuilt || complete ? null : nearest,
      options: options.map((o) => ({
        label: o.label,
        variables: o.variables.map((v) => ({ ...v, set: isSet(v.name) })),
      })),
      lastUse: on ? used : [],
    };
  });
}
