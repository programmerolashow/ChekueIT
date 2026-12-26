/**
 * Turns a risky check result into a scam report the person only has to review
 * and submit. The draft waits in sessionStorage, so it survives signing in.
 */
import type { SentryToolResult } from '../types/assistant';
import type { IdentityReport } from '../types/identity';
import type { UnifiedVerificationRecord, UrlAnalysisReport } from '../types/security';

export interface ReportDraft {
  category: string;
  kind: string;
  subject: string;
  description: string;
  evidenceText: string;
}

const KEY = 'chekueit_report_draft';
const MAX_AGE_MS = 30 * 60_000;
export const REPORT_DRAFT_EVENT = 'chekueit:report-draft';

/** Opens the report form on the community page, filled in. */
export function startReport(draft: ReportDraft): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), draft }));
  } catch {
    // Storage blocked: the form opens empty.
  }
  window.location.hash = '#/community';
  window.dispatchEvent(new Event(REPORT_DRAFT_EVENT));
}

export function peekReportDraft(): ReportDraft | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at: number; draft: ReportDraft } | null;
    return saved && Date.now() - saved.at < MAX_AGE_MS ? saved.draft : null;
  } catch {
    return null;
  }
}

export function clearReportDraft(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}

/* ------------------------------------------------------- From check results */

const risky = (r: { verificationStatus: string; riskScore: number; riskClassification: string }) =>
  r.verificationStatus === 'SUSPICIOUS' ||
  r.verificationStatus === 'HIGH RISK' ||
  r.riskScore >= 60 ||
  r.riskClassification === 'High Risk' ||
  r.riskClassification === 'Critical Risk';

const evidence = (reasons: string[], reference?: string) =>
  [...(reasons.length ? ['Main reasons:', ...reasons.map((r) => `- ${r}`)] : []), ...(reference ? [`ChekueIT reference: ${reference}`] : [])].join('\n').slice(0, 3000);

const isLink = (r: UrlAnalysisReport) => r.payloadType === 'url';

/** Whether to suggest reporting. A shared report from before signing can't be trusted, so it can't start one. */
export const canReport = (record: UnifiedVerificationRecord) => risky(record) && record.sharedIntegrity !== 'legacy_unverified';

/** Null when the result isn't risky enough to suggest reporting. Old saved checks may lack newer fields. */
export function draftFromRecord(record: UnifiedVerificationRecord): ReportDraft | null {
  if (!canReport(record)) return null;
  const p = record.reportPayload ?? ({} as UrlAnalysisReport);
  const reasons = [...(p.scoreFactors ?? [])].filter((f) => f.impact > 0).sort((a, b) => b.impact - a.impact).slice(0, 5).map((f) => `${f.factor}: ${f.evidence}`);
  const verdict = `ChekueIT rated this ${record.riskClassification.toLowerCase()} (${record.riskScore}/100). ${record.summary}`.slice(0, 1200);

  if ('sha256Hash' in p) {
    const link = p.qrAnalyses?.find((q) => isLink(q) && risky(q))?.inputUrl;
    return {
      category: 'fake_document',
      kind: link ? 'url' : 'email',
      subject: link ?? '',
      description: verdict,
      evidenceText: evidence([`Document type: ${p.detectedCategory}`, ...(p.expectedIssuer ? [`Said to be from: ${p.expectedIssuer}`] : []), ...reasons, `File fingerprint (SHA-256): ${p.sha256Hash}`], record.referenceId),
    };
  }
  // What the person received, not where it redirects: scam links often end on a genuine site.
  const received = p.inputUrl || record.subjectTitle;
  const link = p.payloadType ? isLink(p) : record.type === 'url';
  const endsAt = link && p.destinationDomain && !received.toLowerCase().includes(p.destinationDomain.toLowerCase()) ? [`Leads to: ${p.destinationDomain}`] : [];
  return {
    category: record.type === 'qr' ? 'qr_code' : p.forensics?.lookalike ? 'fake_website' : 'suspicious_url',
    kind: link ? 'url' : 'message',
    subject: received,
    description: verdict,
    evidenceText: evidence([...endsAt, ...reasons], record.referenceId),
  };
}

export function draftFromIdentity(r: IdentityReport): ReportDraft | null {
  if (r.classification !== 'suspicious' && r.classification !== 'impersonating') return null;
  const { website, email, claimedOrganization, messageExcerpt } = r.input;
  const about = website
    ? { category: 'fake_website', kind: 'url', subject: website }
    : email
      ? { category: 'email_address', kind: 'email', subject: email.match(/[^\s<>@]+@[^\s<>@]+/)?.[0] ?? '' }
      : { category: 'scam_message', kind: 'message', subject: messageExcerpt ?? '' };
  const reasons = r.findings.filter((f) => f.severity === 'danger' || f.severity === 'warning').slice(0, 5).map((f) => `${f.title}: ${f.detail}`);
  return {
    ...about,
    description: `${claimedOrganization ? `Claims to be ${claimedOrganization}. ` : ''}ChekueIT found: ${r.summary}`.slice(0, 1200),
    evidenceText: evidence([...(website && email ? [`Sender: ${email}`] : []), ...(about.kind !== 'message' && messageExcerpt ? [`Message: ${messageExcerpt}`] : []), ...reasons], r.referenceId),
  };
}

/** `said` is the person's own chat message: the card shows only its start. */
export function draftFromSentry(r: SentryToolResult, said: string): ReportDraft | null {
  if (r.tool === 'my_security') return null;
  // A link can be called suspicious while its score is still moderate.
  if (!r.ok || !(['elevated', 'high', 'critical'].includes(r.tone ?? '') || /^(suspicious|known malicious|high risk)/i.test(r.verdict ?? ''))) return null;
  const email = r.input.match(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/)?.[0];
  const about =
    r.tool === 'check_message'
      ? { category: 'scam_message', kind: 'message', subject: said || r.input }
      : r.tool === 'check_identity' && email
        ? { category: 'email_address', kind: 'email', subject: email }
        : /^(https?:\/\/)?[^\s/:]+\.[^\s/]{2,}(\/\S*)?$/i.test(r.input)
          ? { category: r.tool === 'check_link' ? 'suspicious_url' : 'fake_website', kind: 'url', subject: r.input }
          : { category: 'qr_code', kind: 'message', subject: r.input };
  return {
    ...about,
    description: `ChekueIT found: ${r.verdict ?? 'suspicious'}. ${r.summary ?? ''}`.trim().slice(0, 1200),
    evidenceText: evidence(r.findings?.slice(0, 5) ?? [], r.referenceId),
  };
}
