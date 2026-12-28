/**
 * Community indicators: normalisation (so reports about the same thing are
 * grouped), PII redaction for anything shown publicly, and the lookup the
 * verification engine uses. Pure except lookupCommunity (DB).
 */
import crypto from 'node:crypto';
import { domainToASCII } from 'node:url';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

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

/**
 * One form per number, so reports about it are grouped. `country` (ISO code) is
 * where a number written without its country code comes from. Without it, only
 * Nigerian mobiles are recognised; other numbers keep their digits.
 */
export function normalisePhone(v: string, country?: string | null): string | null {
  const text = v.trim().replace(/^00/, '+');
  const d = text.replace(/\D/g, '');
  if (d.length < 7 || d.length > 15) return null;
  if (text.startsWith('+') || (country && country !== 'NG')) {
    const p = parsePhoneNumberFromString(text, (country || undefined) as CountryCode | undefined);
    if (p?.isValid()) return p.number;
    return `+${d}`;
  }
  if (/^0[789][01]\d{8}$/.test(d)) return `+234${d.slice(1)}`;
  if (/^234[789][01]\d{8}$/.test(d)) return `+${d}`;
  if (/^[789][01]\d{8}$/.test(d)) return `+234${d}`;
  return `+${d}`;
}

/** A complete, valid number: written with its country code, or in the local form of `country`. */
export function isValidPhone(v: string, country?: string | null): boolean {
  const p = parsePhoneNumberFromString(v.trim().replace(/^00/, '+'), (country || undefined) as CountryCode | undefined);
  return p?.isValid() === true;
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

/** International bank account number, with or without spaces. */
const IBAN = /^[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}$/i;

/** Guesses the indicator kind for a value when the reporter did not say. */
export function guessKind(value: string, country?: string | null): IndicatorKind {
  const t = value.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return 'email';
  if (/^@[A-Za-z0-9_.]{2,40}$/.test(t)) return 'handle';
  if (IBAN.test(t)) return 'payment_account';
  if (/^\+?[\d\s()-]{7,20}$/.test(t)) {
    if (country && country !== 'NG' && isValidPhone(t, country)) return 'phone';
    const d = t.replace(/\D/g, '');
    return d.length === 10 && !t.startsWith('+') && !/^[789][01]/.test(d) ? 'payment_account' : 'phone';
  }
  if (/^(https?:\/\/)?[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(t)) return 'url';
  return 'message';
}

export function normaliseIndicator(kind: IndicatorKind, value: string, country?: string | null): NormalisedIndicator {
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
      normalized = normalisePhone(raw, country);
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
      if (IBAN.test(raw)) {
        normalized = raw.replace(/\s/g, '').toUpperCase();
        break;
      }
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
 * moderators: emails, phone numbers, cards, bank accounts (with IBANs and sort
 * codes) and identity numbers such as BVN, NIN, SSN and Aadhaar. It would rather
 * hide too much. The reported identifier itself is published only once confirmed.
 */
export function redactPII(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,3})?\b/g, '[account number]')
    .replace(/\bsort(?: code)?:? ?\d{2}[- ]?\d{2}[- ]?\d{2}\b/gi, '[sort code]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[number]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[card number]')
    .replace(/\b\d{4}[ -]\d{4}[ -]\d{4}\b/g, '[number]')
    .replace(/(?:\+?234|0)[789][01]\d(?:[ -]?\d){7}\b/g, '[phone]')
    .replace(/\+\d[\d ()-]{7,}\d/g, '[phone]')
    .replace(/\(\d{2,5}\)[ -]?\d{3,4}[ -]?\d{3,4}\b/g, '[phone]')
    .replace(/\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/g, '[phone]')
    .replace(/\b0\d{2,4}[ -]\d{3,4}(?:[ -]?\d{3,4})\b/g, '[phone]')
    .replace(/\b\d{8,12}\b/g, '[number]');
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
