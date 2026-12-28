const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProduction = nodeEnv === 'production';

/**
 * Reads an env var, falling back to a dev-only default everywhere except
 * production. In production, a missing value throws at boot instead of
 * silently shipping the dev default — this is the difference between (say)
 * an empty local Mongo and a hardcoded, git-committed AES key encrypting
 * every patient's medical records in prod with a key anyone can read from
 * source control (Session 9 finding).
 */
function required(envVar: string, devFallback: string): string {
  const value = process.env[envVar];
  if (value) return value;
  if (isProduction) {
    throw new Error(
      `${envVar} must be set in production — refusing to silently fall back to a dev/insecure default.`,
    );
  }
  return devFallback;
}

/**
 * The key from a service-account file, as people paste it: line breaks written
 * as \n, sometimes with the file's quotes and comma still round it. Firebase
 * rejects those, and the server then won't start.
 */
export const pastedKey = (value?: string): string | undefined =>
  value
    ?.trim()
    .replace(/^"|",?$/g, '')
    .replace(/\\n/g, '\n');

export default () => ({
  nodeEnv,
  port: parseInt(process.env.PORT ?? '3000', 10),
  mongodb: {
    uri: required('MONGODB_URI', 'mongodb://localhost:27017/ayuva'),
  },
  redis: {
    host: required('REDIS_HOST', 'localhost'),
    port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
  },
  jwt: {
    accessSecret: required('JWT_ACCESS_SECRET', 'dev-access-secret'),
    refreshSecret: required('JWT_REFRESH_SECRET', 'dev-refresh-secret'),
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  },
  // Verified against all three, since the mobile app mints an ID token
  // against whichever OAuth client matches the platform it's running on
  // (FR-1.3). iOS is left unset until that client is created.
  googleOAuth: {
    androidClientId: process.env.GOOGLE_ANDROID_CLIENT_ID,
    webClientId: process.env.GOOGLE_WEB_CLIENT_ID,
    iosClientId: process.env.GOOGLE_IOS_CLIENT_ID,
  },
  storage: {
    // AWS S3 holds every upload when S3_BUCKET is set (production). Unset
    // means local-disk under UPLOAD_DIR, for development only.
    s3Bucket: process.env.S3_BUCKET,
    s3Region: process.env.AWS_REGION ?? 'ap-southeast-2',
    uploadDir: process.env.UPLOAD_DIR ?? './uploads',
    // 32-byte hex key for AES-256-GCM. The dev fallback below is committed to
    // source control, so it must never reach a production encryption op —
    // required() enforces that.
    encryptionKey: required(
      'STORAGE_ENCRYPTION_KEY',
      '4f8d9a2e1c6b7f3a5d0e8c4b2a9f6d1e3c7b5a8f0d2e4c6b8a1f3d5e7c9b0a2d',
    ),
  },
  // Firebase Cloud Messaging (TRD §2/§8, FR-10.3, FR-7.6). Left unset in dev —
  // NotificationsModule falls back to a log-only sender when incomplete;
  // fcm.provider.ts separately fails fast on this same emptiness in production.
  firebase: {
    projectId: process.env.FCM_PROJECT_ID,
    clientEmail: process.env.FCM_CLIENT_EMAIL,
    privateKey: pastedKey(process.env.FCM_PRIVATE_KEY),
    // Optional: only needed if the Expo project enforces push security.
    expoAccessToken: process.env.EXPO_ACCESS_TOKEN,
    // Set to true to allow the log-only push sender even in production (e.g. a
    // free-tier staging deploy without real FCM). Unset/absent in production
    // still fails fast at boot when credentials are missing (fcm.provider.ts).
    logOnly: process.env.FCM_LOG_ONLY === 'true',
  },
  reminders: {
    // How long before a booked slot an appointment reminder fires (FR-7.6).
    appointmentLeadMinutes: parseInt(
      process.env.APPOINTMENT_REMINDER_LEAD_MINUTES ?? '60',
      10,
    ),
    // How many days after a visit a follow-up reminder fires (PRD §7.1 Notifications).
    followUpLeadDays: parseInt(
      process.env.FOLLOW_UP_REMINDER_LEAD_DAYS ?? '3',
      10,
    ),
  },
  // Comma-separated allowed origins for CORS (main.ts) — unset in production
  // means "reject all cross-origin requests" (logged loudly), not "allow all".
  corsAllowedOrigins: process.env.CORS_ALLOWED_ORIGINS,
  // Ayuva's cut of partner consultation payments, shown in the partner Billing
  // split (the admin Payments screen quotes the same 15%).
  payments: {
    platformFeePercent: Number(process.env.PLATFORM_FEE_PERCENT ?? 15),
  },
  mail: {
    from: process.env.MAIL_FROM || 'noreply@ayuva.com',
  },
  resend: {
    apiKey: process.env.RESEND_API_KEY,
  },
  // Takes priority over Resend when set.
  sendgrid: {
    apiKey: process.env.SENDGRID_API_KEY,
  },
  // Meta's WhatsApp Cloud API. Takes priority over Twilio when set. The last
  // four can be left blank, as they are in .env.example.
  whatsappCloud: {
    phoneNumberId: process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID,
    accessToken: process.env.WHATSAPP_CLOUD_TOKEN,
    apiVersion: process.env.WHATSAPP_CLOUD_API_VERSION || 'v23.0',
    language: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en',
    reportTemplate:
      process.env.WHATSAPP_TEMPLATE_REPORT || 'ayuva_report_ready',
    noticeTemplate: process.env.WHATSAPP_TEMPLATE_NOTICE || 'ayuva_notice',
  },
  // Secure links sent by WhatsApp or email (held to 15–30 minutes in code).
  reportLinks: {
    secret: process.env.REPORT_LINK_SECRET,
    ttlMinutes: Number(process.env.REPORT_LINK_TTL_MINUTES ?? 30),
  },
  audit: {
    sealSecret: process.env.AUDIT_SEAL_SECRET,
  },
  // OTP and reminder SMS (sms-sender.ts). Unset = log-only sender.
  sms: {
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID,
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN,
    from: process.env.SMS_FROM,
    whatsappFrom: process.env.TWILIO_WHATSAPP_FROM,
    whatsappContentSid: process.env.TWILIO_WHATSAPP_CONTENT_SID,
    // Link in prescription notices (patient app download / open page).
    patientAppUrl: process.env.PATIENT_APP_URL,
  },
  apple: {
    // Comma-separated audiences accepted on Apple identity tokens: the iOS
    // bundle id, plus the Services ID if web sign-in is added later.
    clientIds: process.env.APPLE_CLIENT_IDS,
  },
  frontend: {
    url: process.env.FRONTEND_URL ?? 'http://localhost:3000',
  },
});
