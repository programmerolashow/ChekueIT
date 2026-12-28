/** Validation of community report submissions (pure; unit-tested in scripts/community-test.mts). */
import {
  guessKind,
  IndicatorError,
  INDICATOR_KINDS,
  normaliseIndicator,
  REPORT_CATEGORIES,
  type IndicatorKind,
  type NormalisedIndicator,
} from './indicators.ts';

/** Which identifier kinds make sense for each category (first = default). */
const CATEGORY_KINDS: Record<string, IndicatorKind[]> = {
  suspicious_url: ['url', 'domain'],
  fake_website: ['url', 'domain'],
  qr_code: ['url', 'domain', 'payment_account', 'message'],
  phone_number: ['phone'],
  email_address: ['email'],
  scam_message: ['message', 'phone', 'email', 'url'],
  fake_job: ['email', 'url', 'phone', 'handle', 'message'],
  impersonation: ['handle', 'url', 'email', 'phone'],
  payment_request: ['payment_account', 'phone', 'url', 'message'],
  fake_business: ['url', 'domain', 'phone', 'email', 'handle'],
  // Who sent it. No 'message': the notes about the document must not become the indicator.
  fake_document: ['email', 'phone', 'url', 'domain', 'handle'],
};

export class CommunityInputError extends Error {}

export interface ReportInput {
  category: string;
  subjectKind?: string;
  subject?: string;
  description: string;
  evidenceText?: string;
  visibility: 'public' | 'private';
  files: Array<{ base64: string }>;
}

/** `country` is the reporter's own, for phone numbers written in local form. */
export function parseReportInput(body: Record<string, unknown> | null, country?: string | null): ReportInput & { indicator: NormalisedIndicator | null } {
  if (!body) throw new CommunityInputError('Invalid request.');
  const category = String(body.category ?? '');
  if (!(REPORT_CATEGORIES as readonly string[]).includes(category)) throw new CommunityInputError('Choose what kind of scam this is.');
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (description.length < 10) throw new CommunityInputError('Describe what happened in at least a sentence.');
  if (description.length > 2000) throw new CommunityInputError('Keep the description under 2,000 characters.');
  const evidenceText = typeof body.evidenceText === 'string' && body.evidenceText.trim() ? body.evidenceText.trim().slice(0, 4000) : undefined;
  const subject = typeof body.subject === 'string' && body.subject.trim() ? body.subject.trim().slice(0, 500) : undefined;
  const visibility = body.visibility === 'public' ? 'public' : 'private';
  const files = Array.isArray(body.files) ? (body.files as Array<{ base64?: unknown }>) : [];
  if (files.length > 3) throw new CommunityInputError('Attach at most 3 screenshots.');

  let indicator: NormalisedIndicator | null = null;
  const allowed = CATEGORY_KINDS[category];
  if (subject) {
    const requested = typeof body.subjectKind === 'string' && (INDICATOR_KINDS as readonly string[]).includes(body.subjectKind) ? (body.subjectKind as IndicatorKind) : guessKind(subject, country);
    const kind = allowed.includes(requested) ? requested : allowed[0];
    try {
      indicator = normaliseIndicator(kind, subject, country);
    } catch (e) {
      if (e instanceof IndicatorError) throw new CommunityInputError(e.message);
      throw e;
    }
  } else if (evidenceText && allowed.includes('message')) {
    // A scam message with no separate identifier is grouped by its text.
    try {
      indicator = normaliseIndicator('message', evidenceText);
    } catch {
      indicator = null;
    }
  }
  if (!indicator && !evidenceText && !files.length) {
    throw new CommunityInputError('Add what you are reporting (a link, number, email, account or the message itself).');
  }
  return {
    category,
    subjectKind: indicator?.kind,
    subject,
    description,
    evidenceText,
    visibility,
    files: files.map((f) => ({ base64: typeof f.base64 === 'string' ? f.base64 : '' })),
    indicator,
  };
}
