import { OrgType, Perm } from '../partner/rbac/partner-permissions';
import { detectHandoff, isHowTo, type Handoff } from './support-rules';

/**
 * The Partner Portal's help bot: where things are and how to do them, matched
 * by rules. It names only screens and buttons that exist, and says so when
 * the member's role can't open one. It never sees or answers about patients.
 */

export interface PortalAnswer {
  reply: string;
  /** Portal screens to offer; the portal shows them under its own menu names. */
  links: string[];
  /** Set when this is one for a person. */
  handoff: Handoff | null;
}

interface HelpTopic {
  key: string;
  match: RegExp;
  reply: string | Partial<Record<OrgType, string>>;
  to?: string | Partial<Record<OrgType, string>>;
  /** Any one of these opens the screen. */
  needs?: Perm[];
}

const { CLINIC, HOSPITAL, DIAGNOSTIC } = OrgType;

/** First match wins, so the narrow ones come first. */
const TOPICS: HelpTopic[] = [
  {
    key: 'share-bill',
    match:
      /\b(?:send|share|whatsapp|e-?mail|link)\b.{0,40}\b(?:bills?|receipts?|invoices?)\b|\b(?:bills?|receipts?|invoices?)\b.{0,40}\b(?:send|share|whatsapp|e-?mail|link|app)\b/i,
    reply:
      'Every bill and receipt has a share row: Send to AYUVA App puts the PDF in the patient’s Medical Vault, WhatsApp and Email send it to them, and Copy link gives a link that works for 7 days.',
    to: '/partner/billing',
    needs: [Perm.BILLING_VIEW],
  },
  {
    key: 'void',
    match:
      /\bvoid\b|\brefund\w*\b|\bcancel\b.{0,15}\breceipt|\bwrong\b.{0,15}\breceipt|\breceipt\b.{0,20}\b(?:wrong|mistake)\b/i,
    reply: {
      [HOSPITAL]:
        'In Billing & Claims, find the receipt in the list. Issue refund gives money back; Void receipt cancels one made by mistake. Both ask for a reason and stay on record.',
      [CLINIC]:
        'In Payments, find the receipt in the list and press Issue refund. It asks for a reason and stays on record.',
      [DIAGNOSTIC]:
        'In Billing, find the receipt in the list and press Issue refund. It asks for a reason and stays on record.',
    },
    to: '/partner/billing',
    needs: [Perm.BILLING_VIEW],
  },
  {
    key: 'claims',
    match: /\bclaims?\b|\bpre-?auth\w*\b|\binsur\w*\b|\bcashless\b|\btpa\b/i,
    reply: {
      [HOSPITAL]:
        'Open Billing & Claims, then the Insurance claims tab. New claims start there, and each one shows whether it is waiting, approved, rejected or paid.',
    },
    to: '/partner/billing',
    needs: [Perm.CLAIMS_MANAGE],
  },
  {
    key: 'payout',
    match: /\bpay-?outs?\b|\bsettle\w*\b|\bcommission\b|\bplatform fee\b/i,
    reply:
      'The billing screen lists every payment. For money taken online it also shows AYUVA’s platform fee and whether your share has been paid out.',
    to: '/partner/billing',
    needs: [Perm.BILLING_VIEW],
  },
  {
    key: 'service-prices',
    match:
      /\b(?:service|ward|room|consultation|test)\b.{0,15}\b(?:prices?|rates?|charges?|fees?)\b|\b(?:prices?|rates?)\b.{0,15}\b(?:list|change|set|update)\b|\b(?:change|set|update)\b.{0,15}\b(?:prices?|rates?|fees?)\b/i,
    reply: {
      [HOSPITAL]:
        'What ward staff can charge for is under Settings, in the Service prices tab.',
      [DIAGNOSTIC]:
        'Prices are part of each test: open Test Catalog and edit the test, or press Add test or Add Package.',
    },
    to: {
      [HOSPITAL]: '/partner/settings?tab=Service prices',
      [DIAGNOSTIC]: '/partner/lab/catalog',
    },
    needs: [Perm.ORG_SETTINGS, Perm.LAB_CATALOG],
  },
  {
    key: 'payment',
    match:
      /\b(?:record|take|collect|enter)\b.{0,15}\bpayments?\b|\bcash\b|\bbills?\b|\bbilling\b|\breceipts?\b|\binvoices?\b|\bpayments?\b/i,
    reply: {
      [HOSPITAL]:
        'Open Billing & Claims. Record payment takes money at the desk and gives you a receipt. The Patient bills tab has every admission’s bill.',
      [CLINIC]:
        'Open Payments and press Record payment. It gives you a numbered receipt to print or share.',
      [DIAGNOSTIC]:
        'Take payment for a test from its order in Order Pipeline. Billing lists everything collected, and Record payment there covers anything else.',
    },
    to: {
      [HOSPITAL]: '/partner/billing',
      [CLINIC]: '/partner/billing',
      [DIAGNOSTIC]: '/partner/lab/queue',
    },
    needs: [Perm.BILLING_VIEW, Perm.LAB_ORDERS_VIEW],
  },
  {
    key: 'availability',
    match:
      /\bavailab\w*\b|\bworking hours\b|\bholidays?\b|\bblock\b.{0,15}\b(?:dates?|days?|slots?)\b|\bslots?\b|\bopening hours\b/i,
    reply:
      'Open Settings, then the Availability tab: set working hours, close single slots and block dates.',
    to: '/partner/settings?tab=Availability',
    needs: [Perm.ORG_SETTINGS, Perm.APPOINTMENTS_MANAGE],
  },
  {
    key: 'blood',
    match:
      /\bblood (?:bank|bags?|units?|stock|requests?)\b|\bcross-?match\w*\b|\bdonors?\b|\btransfus\w*\b/i,
    reply: {
      [HOSPITAL]:
        'Open Blood Bank: stock and fridge readings, donors and their screening, the cross-match queue, and billing. To ask for blood, use the Blood tab in the patient’s case file, or the button under “Blood Arranged” on a theatre case.',
    },
    to: '/partner/blood-bank',
    needs: [Perm.BLOOD_VIEW, Perm.CLAIMS_MANAGE],
  },
  {
    key: 'discharge',
    match: /\bdischarg\w*\b/i,
    reply: {
      [HOSPITAL]:
        'Open the patient in Inpatient & Wards and press Discharge. The bar at the top of their case file shows what is still to be done first.',
    },
    to: '/partner/wards',
    needs: [Perm.WARDS_VIEW],
  },
  {
    key: 'admit',
    match: /\badmit\w*\b|\badmissions?\b|\bbeds?\b|\bwards?\b/i,
    reply: {
      [HOSPITAL]:
        'Open Inpatient & Wards. Admit patient is at the top, and the Bed board shows which beds are free, taken or being cleaned.',
    },
    to: '/partner/wards',
    needs: [Perm.WARDS_VIEW],
  },
  {
    key: 'theatre',
    match: /\bot\b|\btheatres?\b|\bsurger\w*\b|\boperations?\b/i,
    reply: {
      [HOSPITAL]:
        'Open OT Scheduler and press Book a case. Opening a case shows its pre-op checklist, team and stage; the theatre screen shows the same case live.',
    },
    to: '/partner/ot',
    needs: [Perm.OT_VIEW],
  },
  {
    key: 'emergency',
    match: /\ber\b|\bcasualty\b|\btriage\b|\bemergency\b/i,
    reply: {
      [HOSPITAL]:
        'Open Emergency & Triage and press Register arrival. Someone who can’t give a name can be registered as Unidentified.',
    },
    to: '/partner/er',
    needs: [Perm.ER_VIEW],
  },
  {
    key: 'signature',
    match: /\bsignature\b|\bprescription pad\b|\brx pad\b/i,
    reply:
      'Open Settings, then the Prescription pad tab: your name line and signature for the prescriptions you sign.',
    to: '/partner/settings?tab=Prescription pad',
    needs: [Perm.CLINICAL_WRITE],
  },
  {
    key: 'letterhead',
    match: /\bletter-?head\b|\blogo\b|\bfooter\b/i,
    reply:
      'Open Settings, then the Letterhead tab. Your logo and address there appear on bills, prescriptions and reports.',
    to: '/partner/settings?tab=Letterhead',
    needs: [Perm.ORG_SETTINGS],
  },
  {
    key: 'pharmacy',
    match: /\bpharmac\w*\b|\bdispens\w*\b/i,
    reply: {
      [HOSPITAL]:
        'Open Pharmacy. Signed prescriptions wait there to be dispensed, and walk-in sales are billed from the same screen.',
    },
    to: '/partner/pharmacy',
    needs: [Perm.PHARMACY_DISPENSE, Perm.PHARMACY_STOCK],
  },
  {
    key: 'prescription',
    match: /\bprescri\w*\b|\be-?rx\b/i,
    reply:
      'Open Clinical Notes & E-Rx, pick the patient, add the medicines and press Sign & Dispatch E-Prescription. Signing stays locked until AYUVA has checked your medical council registration.',
    to: '/partner/consultation',
    needs: [Perm.CLINICAL_WRITE],
  },
  {
    key: 'stock',
    match: /\bstock\b|\binventory\b|\bexpir\w*\b|\bbatch\w*\b|\breagents?\b/i,
    reply: {
      [HOSPITAL]:
        'Medicines are in Pharmacy; everything else is in Inventory & Central Supply. Receive batch on an item adds what arrived, with its batch number and expiry.',
      [DIAGNOSTIC]:
        'Open Inventory for reagents and consumables, with what is running low or about to expire.',
    },
    to: {
      [HOSPITAL]: '/partner/supply',
      [DIAGNOSTIC]: '/partner/lab/inventory',
    },
    needs: [Perm.SUPPLY_VIEW, Perm.PHARMACY_STOCK, Perm.LAB_INVENTORY],
  },
  {
    key: 'samples',
    match: /\bsamples?\b|\bbarcodes?\b|\bvials?\b|\bphlebotom\w*\b/i,
    reply: {
      [DIAGNOSTIC]:
        'Open Sample Tracking and scan the vial to move it on. A sample that must be taken again: Schedule re-collection on the order.',
      [HOSPITAL]: 'Hospital samples are in Laboratory (LIS).',
    },
    to: {
      [DIAGNOSTIC]: '/partner/lab/samples',
      [HOSPITAL]: '/partner/lis',
    },
    needs: [Perm.LAB_ORDERS_VIEW, Perm.LIS_VIEW],
  },
  {
    key: 'imaging',
    match:
      /\bimaging\b|\bdicom\b|\bx-?rays?\b|\bmri\b|\bct\b|\bscans?\b|\bpacs\b/i,
    reply:
      'Open Imaging Viewer. Studies sent to your organisation are listed there, and Open a study folder reads one from this computer.',
    to: '/partner/imaging',
    needs: [Perm.IMAGING_VIEW],
  },
  {
    key: 'reports',
    match: /\breports?\b|\bresults?\b/i,
    reply: {
      [DIAGNOSTIC]:
        'Open Report Builder. Orders waiting are under To report: fill in the values, then release the report. A released report goes to the patient’s AYUVA app.',
      [HOSPITAL]:
        'Lab results are in Laboratory (LIS). A patient’s own reports are on their page under Patients & Timeline, when they share them with you.',
      [CLINIC]:
        'A patient’s reports are on their page under Patients & Timeline, when they share them with you.',
    },
    to: {
      [DIAGNOSTIC]: '/partner/lab/reports',
      [HOSPITAL]: '/partner/lis',
      [CLINIC]: '/partner/patients',
    },
    needs: [Perm.LAB_REPORTS_DRAFT, Perm.LIS_VIEW, Perm.PATIENTS_VIEW],
  },
  {
    key: 'orders',
    match: /\borders?\b|\bhome collection\b/i,
    reply: {
      [DIAGNOSTIC]:
        'Open Order Pipeline and press New order. Each order moves along from booked to report delivered.',
    },
    to: '/partner/lab/queue',
    needs: [Perm.LAB_ORDERS_VIEW],
  },
  {
    key: 'staff',
    match:
      /\bstaff\b|\binvit\w*\b|\broles?\b|\bpermissions?\b|\bsuspend\w*\b|\b(?:add|new)\b.{0,12}\b(?:doctor|nurse|member|user)s?\b|\bon duty\b|\broster\b/i,
    reply:
      'Open the staff screen and press Invite staff. Their role decides what they can open, and you can suspend or bring back an account from the same list.',
    to: '/partner/staff',
    needs: [Perm.STAFF_VIEW],
  },
  {
    key: 'register',
    match:
      /\bregist\w*\b.{0,20}\bpatients?\b|\b(?:new|add)\b.{0,10}\bpatients?\b|\bpatient\b.{0,10}\bqr\b/i,
    reply:
      'Open the patients screen and press Register patient. If they have the AYUVA app, Register by patient QR fills in their details from the code on their profile.',
    to: '/partner/patients',
    needs: [Perm.PATIENTS_VIEW],
  },
  {
    key: 'appointments',
    match:
      /\bappointments?\b|\bbook\w*\b|\bresched\w*\b|\bwalk-?ins?\b|\bvisits?\b|\bwaiting room\b/i,
    reply: {
      [HOSPITAL]:
        'Open Appointments. Book / Walk-in is at the top; the Waiting room view has today’s arrivals and their tokens.',
      [CLINIC]:
        'Open Appointments. Book / Walk-in is at the top; the Waiting room view has today’s arrivals and their tokens.',
      [DIAGNOSTIC]: 'Open Appointments. Book a test is at the top.',
    },
    to: '/partner/appointments',
    needs: [Perm.APPOINTMENTS_VIEW],
  },
  {
    key: 'referrals',
    match: /\breferr?als?\b|\brefer\b/i,
    reply:
      'Open the referrals screen and press New referral. The other side accepts or declines, and you see their answer in the same list.',
    to: '/partner/referrals',
    needs: [Perm.REFERRALS_VIEW],
  },
  {
    key: 'password',
    match:
      /\bpassword\b|\bsign(?:ed)?[ -]?(?:in|out)\b|\blog(?:ged)?[ -]?(?:in|out)\b/i,
    reply:
      'To change a password, sign out and press Forgot password? on the sign-in page. Each login works in one place at a time, and signs out after 10 minutes without activity.',
  },
  {
    key: 'notifications',
    match: /\bnotif\w*\b|\balerts?\b|\bwebhooks?\b/i,
    reply:
      'Open Notification Center to choose who hears about what, and whether it comes in the portal, by email, SMS, WhatsApp or on the phone.',
    to: '/partner/notifications',
  },
  {
    key: 'security',
    match: /\baudit\b|\bactivity log\b|\blogs?\b|\bfreeze\b|\bsuspicious\b/i,
    reply:
      'Open Security & Logs to see who opened or changed what. Suspicious activity is flagged there, and the account can be frozen on the spot.',
    to: '/partner/security',
    needs: [Perm.SECURITY_AUDIT],
  },
  {
    key: 'analytics',
    match: /\banalytics?\b|\bstatistics\b|\brevenue\b|\bfootfall\b/i,
    reply:
      'The analytics screen has visits, income and how busy each part of your organisation is, for the period you pick.',
    to: '/partner/analytics',
    needs: [Perm.ANALYTICS],
  },
  {
    key: 'theme',
    match: /\bdark (?:mode|theme)\b|\blight (?:mode|theme)\b|\btheme\b/i,
    reply: 'Light, Dark and System are at the bottom of the side menu.',
  },
  {
    key: 'catalogue',
    match: /\bcatalog\w*\b|\bpackages?\b|\btests?\b/i,
    reply: {
      [DIAGNOSTIC]:
        'Open Test Catalog. Add test and Add Package are at the top, and each test has its price, sample and turnaround.',
    },
    to: '/partner/lab/catalog',
    needs: [Perm.LAB_CATALOG],
  },
  {
    key: 'patients',
    match: /\bpatients?\b|\btimeline\b/i,
    reply:
      'The patients screen lists everyone your organisation cares for. Opening one shows their timeline.',
    to: '/partner/patients',
    needs: [Perm.PATIENTS_VIEW],
  },
];

export const PORTAL_UNKNOWN =
  'I don’t have an answer for that one. I can help with patients, visits, bills, reports, staff and settings, or pass you to AYUVA’s support team.';

function forOrg<T>(
  value: T | Partial<Record<OrgType, T>> | undefined,
  org: OrgType,
): T | undefined {
  if (value === undefined || typeof value === 'string') return value;
  return (value as Partial<Record<OrgType, T>>)[org];
}

export function portalAnswer(
  text: string,
  who: { orgType: OrgType; permissions: readonly Perm[] },
  previous?: string,
): PortalAnswer {
  const topic = TOPICS.find(
    (t) => t.match.test(text) && forOrg(t.reply, who.orgType) !== undefined,
  );
  const handoff = detectHandoff(text, previous);
  // "How do I void a wrong receipt?" is a question the bot can answer.
  if (handoff && !(topic && handoff.reason !== 'asked' && isHowTo(text)))
    return {
      reply: 'This one is for AYUVA’s support team.',
      links: [],
      handoff,
    };
  if (!topic) return { reply: PORTAL_UNKNOWN, links: [], handoff: null };

  const to = forOrg(topic.to, who.orgType);
  const allowed =
    !topic.needs || topic.needs.some((p) => who.permissions.includes(p));
  return {
    reply: allowed
      ? forOrg(topic.reply, who.orgType)!
      : `${forOrg(topic.reply, who.orgType)!} Your role can’t open that screen, so please ask your organisation’s admin.`,
    links: allowed && to ? [to] : [],
    handoff: null,
  };
}
