import { db, isDbConfigured } from './db.ts';

/**
 * Platform settings stored in `system_settings` (feature configuration lives
 * in the DB, not env vars). Every setting listed here is enforced server-side;
 * nothing is display-only. Values are cached per isolate for 30 s.
 */

export const PROVIDER_IDS = ['urlhaus', 'openphish', 'google_safe_browsing', 'virustotal'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface PlatformSettings {
  /** Analysis endpoints answer 503 for non-admins while enabled. */
  maintenance_mode: { enabled: boolean; message: string };
  /** First sign-in creates an account only while open. */
  registrations_open: boolean;
  /** Document upload limit in MB (platform hard cap 10). */
  upload_max_mb: number;
  /** A low URL score is "SAFE INDICATORS" only when at least this many providers answered. */
  intel_min_providers_for_safe: number;
  /** Threat-intel providers switched off by an administrator. */
  providers_disabled: ProviderId[];
  /** Shown to users in account and error messages. */
  support_email: string;
  /** Sender for account emails, on a domain verified in Resend. Empty = emails off. */
  email_from: string;
  /** Checks a signed-out visitor may run per day, per IP address. 0 = sign-in required. */
  guest_daily_checks: number;
  /** VAT added on top of plan prices at checkout, in percent (Nigeria: 7.5). */
  vat_percent: number;
  /** Days a subscription keeps its plan after a renewal payment fails. */
  billing_grace_days: number;
  /** Lets people start new paid subscriptions. Off = existing ones still renew. */
  billing_checkout_open: boolean;
  /** Offer Flutterwave next to Paystack at checkout. Existing Flutterwave plans renew either way. */
  flutterwave_enabled: boolean;
  /** Offer Paddle for the currencies switched on for it. Existing Paddle plans renew either way. */
  paddle_enabled: boolean;
  /** Publish new regional prices by itself when rates or naira prices change. */
  regional_auto_publish: boolean;
  /** How far a rate must move from the published one before that happens, in percent. */
  regional_drift_percent: number;
  /** Google sign-ins after this time need a phone number (ISO date and time). Empty = never. */
  phone_required_since: string;
  /** Ask Google for the phone number at sign-in. Needs our own Google app with that permission approved. */
  google_phone_enabled: boolean;
  /** Days a person waits after a rejected organisation application before sending a new one. */
  org_application_wait_days: number;
  /** Different features someone uses before we ask for feedback (2 or 3). */
  feedback_prompt_features: number;
  /** Hours before asking again after each "Not Now"; the last one repeats. */
  feedback_reminder_hours: string;
  /** Send receipts, invoices and bills to the document intelligence provider (Veryfi) for a second reading. */
  document_intelligence_enabled: boolean;
  /** Days after "resolved" before a complaint closes by itself. 0 = never. */
  complaint_auto_close_days: number;
  /** Days after closing during which the person can reopen their complaint. */
  complaint_reopen_days: number;
  /** Automatic website checks one Browser Guard account may use a day. 0 = off. */
  guard_daily_site_checks: number;
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  maintenance_mode: { enabled: false, message: 'ChekueIT is undergoing scheduled maintenance. Please try again shortly.' },
  registrations_open: true,
  upload_max_mb: 10,
  intel_min_providers_for_safe: 2,
  providers_disabled: [],
  support_email: '',
  email_from: '',
  guest_daily_checks: 3,
  vat_percent: 7.5,
  billing_grace_days: 3,
  billing_checkout_open: true,
  flutterwave_enabled: true,
  paddle_enabled: true,
  regional_auto_publish: true,
  regional_drift_percent: 5,
  phone_required_since: '',
  google_phone_enabled: false,
  org_application_wait_days: 0,
  feedback_prompt_features: 3,
  feedback_reminder_hours: '6, 24, 48',
  document_intelligence_enabled: false,
  complaint_auto_close_days: 7,
  complaint_reopen_days: 30,
  guard_daily_site_checks: 300,
};

export const SETTING_META: Record<keyof PlatformSettings, { label: string; description: string; sensitive: boolean }> = {
  maintenance_mode: {
    label: 'Maintenance mode',
    description: 'Pauses document, QR and link analysis for everyone except administrators.',
    sensitive: true,
  },
  registrations_open: {
    label: 'New registrations',
    description: 'When closed, people who have never signed in before cannot create an account.',
    sensitive: true,
  },
  upload_max_mb: { label: 'Upload size limit (MB)', description: 'Largest document accepted for analysis (1–10).', sensitive: false },
  intel_min_providers_for_safe: {
    label: 'Providers required for a "safe" result',
    description: 'Below this many answering threat-intel providers, a low score is reported as inconclusive (1–4).',
    sensitive: true,
  },
  providers_disabled: {
    label: 'Disabled threat-intel providers',
    description: 'Disabled providers are skipped and reported as switched off, never as clean.',
    sensitive: true,
  },
  support_email: { label: 'Support email', description: 'Contact address shown to users.', sensitive: false },
  email_from: {
    label: 'Email sender',
    description: 'From address for account emails, e.g. ChekueIT <hello@chekueit.digital>. Its domain must be verified in Resend. Empty turns emails off.',
    sensitive: true,
  },
  guest_daily_checks: {
    label: 'Checks without an account (per day)',
    description: 'How many checks a signed-out visitor can run per day from one IP address (0–50). 0 means everyone must sign in.',
    sensitive: true,
  },
  vat_percent: {
    label: 'VAT on subscriptions (%)',
    description: 'Added on top of plan prices at checkout and shown on invoices (0–50, e.g. 7.5).',
    sensitive: true,
  },
  billing_grace_days: {
    label: 'Grace period after a failed renewal (days)',
    description: 'How long a subscription keeps its plan while a renewal payment is retried (0–14). After that it drops to the free plan.',
    sensitive: true,
  },
  complaint_auto_close_days: {
    label: 'Close resolved complaints after (days)',
    description: 'A resolved complaint closes by itself when the person does not answer in this time (0–90). 0 means it stays open until someone closes it.',
    sensitive: false,
  },
  complaint_reopen_days: {
    label: 'Complaints can be reopened for (days)',
    description: 'How long after closing the person can say the problem is still there (0–90). After that they send a new complaint.',
    sensitive: false,
  },
  guard_daily_site_checks: {
    label: 'Browser Guard: automatic website checks a day',
    description: 'How many different websites one account can have checked automatically each day (0–5000). They do not use up monthly checks. 0 leaves only the on-device protection.',
    sensitive: false,
  },
  billing_checkout_open: {
    label: 'Accept new subscriptions',
    description: 'When off, nobody can start or upgrade a paid plan. Existing subscriptions keep renewing.',
    sensitive: true,
  },
  flutterwave_enabled: {
    label: 'Offer Flutterwave at checkout',
    description: 'People can choose Paystack or Flutterwave when they pay. When off, only Paystack is offered; plans already paid with Flutterwave keep renewing.',
    sensitive: true,
  },
  paddle_enabled: {
    label: 'Offer Paddle at checkout',
    description: 'People outside Nigeria can pay through Paddle in the currencies switched on under Billing, Regional prices. When off, nobody new can; plans already paid with Paddle keep renewing.',
    sensitive: true,
  },
  regional_auto_publish: {
    label: 'Update regional prices automatically',
    description: 'Publishes new prices in other currencies when the naira prices change or exchange rates move. Moves of 25% or more always wait for you. Existing subscribers keep their price.',
    sensitive: true,
  },
  regional_drift_percent: {
    label: 'Rate change before regional prices update',
    description: 'How far an exchange rate must move from the published one, in percent (1 to 20).',
    sensitive: true,
  },
  phone_required_since: {
    label: 'Phone number required since',
    description: 'Anyone who signs in with Google after this time must have a phone number, e.g. 2026-12-23T09:00:00Z. People still signed in from before are not asked. Empty turns this off.',
    sensitive: true,
  },
  google_phone_enabled: {
    label: 'Read phone numbers from Google',
    description: 'Turn on only after your own Google app is set up in Neon Auth and Google has approved its phone number permission. Otherwise sign-in may show a warning or fail.',
    sensitive: true,
  },
  org_application_wait_days: {
    label: 'Wait after a rejected organisation application (days)',
    description: 'How long someone waits before they can apply again (0–90). 0 means they can apply again at once.',
    sensitive: false,
  },
  feedback_prompt_features: {
    label: 'Features used before asking for feedback',
    description: 'How many different features someone must finish using before the star rating question appears (2 or 3).',
    sensitive: false,
  },
  feedback_reminder_hours: {
    label: 'Feedback reminders (hours)',
    description: 'How long to wait after each "Not Now", separated by commas, e.g. 6, 24, 48. The last number repeats.',
    sensitive: false,
  },
  document_intelligence_enabled: {
    label: 'Second reading by Veryfi',
    description: 'Sends receipts, invoices and bills to Veryfi, outside ChekueIT, and adds what it finds to the result. Each document costs money. Other documents are never sent.',
    sensitive: true,
  },
};

/** '6, 24, 48' → [6, 24, 48] */
export const reminderHours = (s: string): number[] => s.split(',').map((x) => Number(x.trim()));

type Key = keyof PlatformSettings;

/** Validates and normalises a value for `key`; returns an error string when invalid. */
export function validateSetting(key: string, value: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  switch (key as Key) {
    case 'maintenance_mode': {
      const v = value as { enabled?: unknown; message?: unknown };
      if (!v || typeof v !== 'object' || typeof v.enabled !== 'boolean') return { ok: false, error: 'enabled must be true or false.' };
      const message = typeof v.message === 'string' ? v.message.trim().slice(0, 300) : DEFAULT_SETTINGS.maintenance_mode.message;
      return { ok: true, value: { enabled: v.enabled, message: message || DEFAULT_SETTINGS.maintenance_mode.message } };
    }
    case 'registrations_open':
      return typeof value === 'boolean' ? { ok: true, value } : { ok: false, error: 'Must be true or false.' };
    case 'upload_max_mb': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 1 && n <= 10 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 1 to 10.' };
    }
    case 'intel_min_providers_for_safe': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 1 && n <= 4 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 1 to 4.' };
    }
    case 'providers_disabled': {
      if (!Array.isArray(value)) return { ok: false, error: 'Must be a list of provider ids.' };
      const ids = [...new Set(value.map(String))];
      if (ids.some((id) => !(PROVIDER_IDS as readonly string[]).includes(id))) return { ok: false, error: 'Unknown provider id.' };
      // Dependency check: never allow every provider to be switched off.
      if (ids.length >= PROVIDER_IDS.length) return { ok: false, error: 'At least one threat-intel provider must stay enabled.' };
      return { ok: true, value: ids };
    }
    case 'support_email': {
      const s = typeof value === 'string' ? value.trim().toLowerCase() : '';
      if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return { ok: false, error: 'Must be a valid email address or empty.' };
      return { ok: true, value: s.slice(0, 254) };
    }
    case 'email_from': {
      const s = typeof value === 'string' ? value.trim() : '';
      if (!s) return { ok: true, value: '' };
      // "Name <addr@domain>" or "addr@domain"; no line breaks (header injection).
      const m = /^(?:([^<>\r\n"]{1,60}) <([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)>|([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+))$/.exec(s);
      if (!m) return { ok: false, error: 'Use "Name <address@your-domain>" or just the address.' };
      return { ok: true, value: s.slice(0, 200) };
    }
    case 'guest_daily_checks': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n <= 50 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 0 to 50.' };
    }
    case 'vat_percent': {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 && n <= 50 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6
        ? { ok: true, value: n }
        : { ok: false, error: 'Must be a percentage from 0 to 50 with at most two decimals.' };
    }
    case 'regional_drift_percent': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 1 && n <= 20 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 1 to 20.' };
    }
    case 'billing_grace_days': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n <= 14 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 0 to 14.' };
    }
    case 'org_application_wait_days': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n <= 90 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 0 to 90.' };
    }
    case 'complaint_auto_close_days':
    case 'complaint_reopen_days': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n <= 90 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 0 to 90.' };
    }
    case 'guard_daily_site_checks': {
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n <= 5000 ? { ok: true, value: n } : { ok: false, error: 'Must be a whole number from 0 to 5000.' };
    }
    case 'feedback_prompt_features': {
      const n = Number(value);
      return n === 2 || n === 3 ? { ok: true, value: n } : { ok: false, error: 'Must be 2 or 3.' };
    }
    case 'feedback_reminder_hours': {
      const s = typeof value === 'string' ? value.trim() : '';
      const n = reminderHours(s);
      return /^\d+(\s*,\s*\d+){0,4}$/.test(s) && n.every((h) => h >= 1 && h <= 720)
        ? { ok: true, value: n.join(', ') }
        : { ok: false, error: 'Use 1 to 5 whole numbers from 1 to 720, separated by commas, e.g. 6, 24, 48.' };
    }
    case 'phone_required_since': {
      const s = typeof value === 'string' ? value.trim() : '';
      if (!s) return { ok: true, value: '' };
      const t = /^\d{4}-\d{2}-\d{2}T/.test(s) ? Date.parse(s) : NaN;
      return Number.isNaN(t) ? { ok: false, error: 'Use a date and time like 2026-12-23T09:00:00Z, or leave it empty.' } : { ok: true, value: new Date(t).toISOString() };
    }
    case 'google_phone_enabled':
    case 'document_intelligence_enabled':
    case 'billing_checkout_open':
    case 'flutterwave_enabled':
    case 'paddle_enabled':
    case 'regional_auto_publish':
      return typeof value === 'boolean' ? { ok: true, value } : { ok: false, error: 'Must be true or false.' };
    default:
      return { ok: false, error: 'Unknown setting.' };
  }
}

let cache: { value: PlatformSettings; expiresAt: number } | null = null;

export async function getSettings(): Promise<PlatformSettings> {
  if (cache && cache.expiresAt > Date.now()) return cache.value;
  const merged: PlatformSettings = structuredClone(DEFAULT_SETTINGS);
  if (isDbConfigured()) {
    try {
      const sql = db();
      const rows = await sql`SELECT key, value FROM system_settings`;
      for (const r of rows) {
        const checked = validateSetting(String(r.key), r.value);
        if (checked.ok) (merged as unknown as Record<string, unknown>)[String(r.key)] = checked.value;
      }
    } catch (err) {
      console.error('[settings] load failed, using defaults:', err);
    }
  }
  cache = { value: merged, expiresAt: Date.now() + 30_000 };
  return merged;
}

export function invalidateSettingsCache(): void {
  cache = null;
}
