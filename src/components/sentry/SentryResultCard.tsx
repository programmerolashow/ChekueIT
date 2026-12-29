/** The card for a check Sentry ran. Shared by the website and Browser Guard. */
import type { ReactNode } from 'react';
import { tLong } from '../../i18n';
import { NO_OFFICIAL_TEXT, safeHref } from '../../shared/destination';
import type { SentryToolResult } from '../../types/assistant';
import { Badge, type Tone } from '../ui/primitives';
import { ArrowRight } from '../ui/icons';

const TOOL_LABEL: Record<SentryToolResult['tool'], string> = {
  check_link: 'Link check',
  check_identity: 'Identity check',
  check_message: 'Message check',
  my_security: 'Your saved checks',
};

const PAGE_LABEL: Record<NonNullable<SentryToolResult['page']>, string> = {
  url: 'Check a link',
  identity: 'Check an identity',
  qr: 'Scan a QR code',
  documents: 'Check a document',
  community: 'Community reports',
  security: 'Security centre',
};

/** "Title: detail", translated part by part and then kept short. */
function findingText(finding: string, max = 200): string {
  const at = finding.indexOf(': ');
  const text = at > 0 ? `${tLong(finding.slice(0, at))}: ${tLong(finding.slice(at + 2))}` : tLong(finding);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function SentryResultCard({ r, onOpen, children }: { r: SentryToolResult; onOpen: (page: string) => void; children?: ReactNode }) {
  if (!r.ok) {
    return (
      <div className="rounded-2xl border border-line px-3.5 py-3 text-sm">
        <div className="text-xs text-ink-muted">{TOOL_LABEL[r.tool]} · not completed</div>
        <div className="mt-1 text-ink">{r.error}</div>
      </div>
    );
  }
  const tone: Tone = r.tone ?? 'neutral';
  return (
    <div className="rounded-2xl border border-line overflow-hidden">
      <div className="px-3.5 py-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-ink-muted">{TOOL_LABEL[r.tool]}</span>
          {typeof r.score === 'number' && <span className="text-xs text-ink-muted tabular-nums">Risk {r.score}/100</span>}
        </div>
        <div className="text-xs font-mono text-ink-muted break-all">{r.input}</div>
        <Badge tone={tone} className="whitespace-normal h-auto py-1">
          {r.verdict}
        </Badge>
        {r.leadsTo && (
          <p className="text-xs text-ink wrap-anywhere">
            <span className="text-ink-muted">{r.input && /^https?:|\./i.test(r.input) ? 'Leads to' : 'Contains'}: </span>
            {r.leadsTo}
          </p>
        )}
        {r.official && safeHref(r.official.page?.url ?? r.official.url) && (
          <div className="rounded-xl bg-risk-low-soft text-risk-low-ink px-3 py-2.5 text-xs space-y-1">
            <p className="font-semibold">Find the legitimate website</p>
            <a href={safeHref(r.official.page?.url ?? r.official.url)!} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 break-all">
              {r.official.organisation} {r.official.page?.label ?? 'official website'}: {r.official.page?.url ?? r.official.url}
            </a>
            {r.official.note && <p>{r.official.note}</p>}
          </div>
        )}
        {r.noOfficialFound && <p className="text-xs text-ink-muted">{NO_OFFICIAL_TEXT}</p>}
        {r.findings && r.findings.length > 0 && (
          <ul className="space-y-1 text-xs text-ink-muted list-disc ps-4">
            {r.findings.slice(0, 3).map((f, i) => (
              <li key={i}>{findingText(f)}</li>
            ))}
          </ul>
        )}
        {children}
      </div>
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-sunken text-[11px] text-ink-faint">
        <span className="truncate">{r.referenceId ? `Ref ${r.referenceId}` : 'ChekueIT check'}</span>
        {r.page && (
          <button type="button" onClick={() => onOpen(r.page!)} className="inline-flex items-center gap-1 text-brand-soft-ink font-medium shrink-0">
            {PAGE_LABEL[r.page]} <ArrowRight className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
