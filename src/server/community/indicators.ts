/**
 * Community indicators: normalisation (so reports about the same thing are
 * grouped), PII redaction for anything shown publicly, and the lookup the
 * verification engine uses. Pure except lookupCommunity (DB).
 */
import crypto from 'node:crypto';
import { domainToASCII } from 'node:url';

export const INDICATOR_KINDS = ['url', 'domain', 'phone', 'email', 'handle', 'payment_account', 'message'] as const;
export type IndicatorKind = (typeof INDICATOR_KINDS)[number];

export const REPORT_CATEGORIES = [
  'suspicious_url', 'fake_website', 'phone_number', 'scam_message', 'fake_job', 'email_address',
  'impersonation', 'payment_request', 'qr_code', 'fake_business', 'fake_document',
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/** Distinct reporters needed before an indicator is marked "corroborated" (still not confirmed). */
export const CORROBORATION_THRESHOLD = 3;

export class IndicatorError extends Error {}

export interface NormalisedIndicator {
  kind: IndicatorKind;
  normalized: string;
  hash: string;
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Nigerian numbers to +234…; others keep their digits with a leading +. */
export function normalisePhone(v: string): string | null {
  const digits = v.replace(/[^\d+]/g, '');
  const d = digits.replace(/\+/g, '');
  if (d.length < 7 || d.length > 15) return null;
  if (/^0[789][01]\d{8}$/.test(d)) return `+234${d.slice(1)}`;
  if (/^234[789][01]\d{8}$/.test(d)) return `+${d}`;
  if (/^[789][01]\d{8}$/.test(d)) return `+234${d}`;
  return `+${d}`;
}

function normaliseUrl(v: string): { kind: 'url' | 'domain'; value: string } | null {
  const t = v.trim();
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = (domainToASCII(u.hostname.toLowerCase()) || u.hostname.toLowerCase()).replace(/^www\./, '').replace(/\.$/, '');
    if (!/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(host) && !/^xn--/.test(host)) return null;
    const path = u.pathname.replace(/\/+$/, '');
    // A bare domain is a domain indicator; anything with a path is a URL (query and fragment dropped).
    return path ? { kind: 'url', value: `${host}${path}`.slice(0, 500) } : { kind: 'domain', value: host };
  } catch {
    return null;
  }
}

/** Guesses the indicator kind for a value when the reporter did not say. */
export function guessKind(value: string): IndicatorKind {
  const t = value.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return 'email';
  if (/^@[A-Za-z0-9_.]{2,40}$/.test(t)) return 'handle';
  if (/^\+?[\d\s()-]{7,20}$/.test(t)) {
    const d = t.replace(/\D/g, '');
    return d.length === 10 && !t.startsWith('+') && !/^[789][01]/.test(d) ? 'payment_account' : 'phone';
  }
  if (/^(https?:\/\/)?[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(t)) return 'url';
  return 'message';
}

export function normaliseIndicator(kind: IndicatorKind, value: string): NormalisedIndicator {
  const raw = value.trim().slice(0, 4000);
  if (!raw) throw new IndicatorError('Enter what you are reporting.');
  let k: IndicatorKind = kind;
  let normalized: string | null = null;
  switch (kind) {
    case 'url':
    case 'domain': {
      const n = normaliseUrl(raw);
      if (!n) throw new IndicatorError('That does not look like a web address.');
      k = n.kind;
      normalized = n.value;
      break;
    }
    case 'phone':
      normalized = normalisePhone(raw);
      if (!normalized) throw new IndicatorError('That does not look like a phone number.');
      break;
    case 'email':
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) throw new IndicatorError('That does not look like an email address.');
      normalized = raw.toLowerCase();
      break;
    case 'handle':
      normalized = raw.replace(/^@/, '').toLowerCase();
      if (!/^[a-z0-9_.]{2,60}$/.test(normalized)) throw new IndicatorError('Enter the account name, like @example_handle.');
      break;
    case 'payment_account': {
      const d = raw.replace(/\D/g, '');
      if (d.length < 6 || d.length > 20) throw new IndicatorError('Enter the account number (digits only).');
      normalized = d;
      break;
    }
    case 'message':
      normalized = raw.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 500);
      if (normalized.length < 10) throw new IndicatorError('Paste at least a sentence of the message.');
      break;
  }
  return { kind: k, normalized: normalized!, hash: sha256(`${k}:${normalized}`) };
}

/**
 * Masks personal data before text is shown to anyone but the reporter and
 * moderators: emails, phone numbers, 10–11 digit account/BVN/NIN numbers and
 * card-like numbers. The reported identifier itself is published only once confirmed.
 */
export function redactPII(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[card number]')
    .replace(/(?:\+?234|0)[789][01]\d(?:[ -]?\d){7}\b/g, '[phone]')
    .replace(/\b\d{10,11}\b/g, '[number]')
    .replace(/\+\d[\d ()-]{7,}\d/g, '[phone]');
}

/** Public display: a confirmed indicator is shown in full; anything else never. */
export function displayIndicator(kind: IndicatorKind, normalized: string): string {
  if (kind === 'message') return normalized.length > 80 ? `${normalized.slice(0, 80)}…` : normalized;
  if (kind === 'payment_account') return `${normalized.slice(0, 3)}****${normalized.slice(-3)}`;
  return normalized;
}

export interface CommunityHit {
  kind: IndicatorKind;
  value: string;
  status: 'corroborated' | 'confirmed';
  reports: number;
  reporters: number;
  category: string | null;
}

type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Record<string, unknown>[]>;

/** Corroborated and confirmed indicators matching any candidate. Unreviewed/rejected are never returned. */
export async function lookupCommunity(sql: Sql, candidates: Array<{ kind: IndicatorKind; value: string }>): Promise<CommunityHit[]> {
  const hashes: string[] = [];
  for (const c of candidates) {
    try {
      hashes.push(normaliseIndicator(c.kind, c.value).hash);
    } catch {
      /* skip values that cannot be normalised */
    }
  }
  if (!hashes.length) return [];
  const rows = await sql`
    SELECT kind, value_normalized, status, report_count, distinct_reporters, top_category
    FROM community_indicators
    WHERE value_hash = ANY(${hashes}) AND status IN ('corroborated', 'confirmed')`;
  return rows.map((r) => ({
    kind: r.kind as IndicatorKind,
    value: String(r.value_normalized),
    status: r.status as 'corroborated' | 'confirmed',
    reports: Number(r.report_count),
    reporters: Number(r.distinct_reporters),
    category: (r.top_category as string | null) ?? null,
  }));
}
