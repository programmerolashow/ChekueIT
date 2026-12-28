import { dateLocale, inZone } from '../../i18n';
import { sectionHref } from '../../lib/router';
import { checklistOf } from '../../shared/securityChecklists';
import type { AreaStatus, AssessmentChange, EvidenceSource, RiskLevel, SecurityAssessment, SecurityFinding } from '../../shared/networkSecurity';
import { AlertTriangle, CheckCircle2, HelpCircle, InfoCircle } from '../ui/icons';
import { Badge, Button, Card, CardHeader, cx, Notice, type Tone } from '../ui/primitives';

export const LEVEL: Record<RiskLevel, { label: string; tone: Tone }> = {
  low: { label: 'Low risk', tone: 'low' },
  moderate: { label: 'Moderate risk', tone: 'moderate' },
  high: { label: 'High risk', tone: 'high' },
  critical: { label: 'Critical risk', tone: 'critical' },
  inconclusive: { label: 'Inconclusive', tone: 'neutral' },
};
export const STATUS: Record<Exclude<AreaStatus, 'assessed'>, string> = {
  inconclusive: 'Inconclusive', out_of_date: 'Out of date', active: 'Active', not_assessed: 'Not assessed', not_available: 'Not available yet',
};
const SOURCE: Record<EvidenceSource, string> = { user: 'Your answer', measured: 'Measured', comparison: 'Compared' };
const DOT: Record<SecurityFinding['severity'], string> = { positive: 'bg-risk-low', info: 'bg-ink-faint', warning: 'bg-risk-elevated', danger: 'bg-risk-critical' };
const SEVERITY: Record<SecurityFinding['severity'], string> = { positive: 'Good', info: 'Note', warning: 'Warning', danger: 'Serious warning' };

export const when = (iso: string) => new Date(iso).toLocaleString(dateLocale('en-NG'), inZone({ dateStyle: 'medium', timeStyle: 'short' }));
export const kindLabel = (k: SecurityAssessment['kind']) => (k === 'wifi' ? 'Wi-Fi check' : `${checklistOf(k).label} check`);

export function AssessmentReport({ report: r, change, onAgain }: { report: SecurityAssessment; change: AssessmentChange | null; onAgain: () => void }) {
  return (
    <div className="space-y-4 min-w-0">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-ink-faint">{kindLabel(r.kind)} · {when(r.createdAtIso)}</p>
            <h2 className="text-lg font-semibold text-ink wrap-anywhere">{r.subject}</h2>
          </div>
          <Badge tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Badge>
        </div>
        <p className="text-sm text-ink mt-3 leading-6">{r.summary}</p>
        <p className="text-xs text-ink-faint mt-2">
          {r.score === null ? 'No risk score: there was too little information.' : `Risk score ${r.score} out of 100. Higher means more risk.`}
        </p>
      </Card>

      {change && (
        <Card>
          <CardHeader title={`Since your check on ${when(change.previousAtIso)}`} />
          <p className="mt-2 text-[13px] text-ink">
            {change.previousScore === null || r.score === null
              ? 'The risk scores cannot be compared, because one check did not have enough information.'
              : change.previousScore === r.score ? `The risk score is still ${r.score}.` : r.score > change.previousScore ? `The risk score went up from ${change.previousScore} to ${r.score}.` : `The risk score went down from ${change.previousScore} to ${r.score}.`}
          </p>
          {([['New warnings', change.added], ['Did not come up this time', change.gone]] as const).map(([title, items]) => items.length > 0 && (
            <div key={title} className="mt-3">
              <h4 className="text-[13px] font-semibold text-ink">{title}</h4>
              <ul className="mt-1 text-[13px] text-ink-muted list-disc ps-4 space-y-1">{items.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          ))}
        </Card>
      )}

      <Card>
        <CardHeader title="What to do" />
        <ul className="mt-3 space-y-2 text-[13px] text-ink">
          {r.actions.map((a) => <li key={a} className="flex gap-2 leading-5"><CheckCircle2 className="size-4 shrink-0 mt-0.5 text-ink-faint" />{a}</li>)}
        </ul>
      </Card>

      <Card>
        <CardHeader title="Evidence" description="What was found, and where it came from." />
        {r.findings.length === 0 ? <p className="text-[13px] text-ink-muted mt-3">Nothing to show yet.</p> : (
          <ul className="mt-3 space-y-3">
            {r.findings.map((f) => (
              <li key={f.title} className="flex gap-3">
                <span className={cx('size-2 rounded-full mt-1.5 shrink-0', DOT[f.severity])} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-ink wrap-anywhere"><span className="sr-only">{SEVERITY[f.severity]}: </span>{f.title}</div>
                  <div className="text-xs text-ink-muted leading-5 wrap-anywhere">{f.detail}</div>
                </div>
                <span className="text-xs text-ink-faint shrink-0">{SOURCE[f.source]}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="What was not checked" description="Missing information is not counted as a problem, or as a pass." />
        <ul className="mt-3 space-y-2 text-[13px] text-ink-muted">
          {r.gaps.map((g) => <li key={g} className="flex gap-2 leading-5"><HelpCircle className="size-4 shrink-0 mt-0.5 text-ink-faint" />{g}</li>)}
        </ul>
        <ul className="mt-4 pt-3 border-t border-line text-xs text-ink-faint space-y-1 list-disc ps-4">
          {r.limits.map((l) => <li key={l}>{l}</li>)}
        </ul>
      </Card>

      {r.kind === 'wifi' && (r.level === 'high' || r.level === 'critical') && (
        <Notice tone="elevated" icon={AlertTriangle}>Were you tricked by a fake hotspot? <a className="underline font-medium" href={sectionHref('community')}>Report it</a> so others can be warned.</Notice>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-ink-faint inline-flex items-center gap-1.5"><InfoCircle className="size-4" />Saved in your security history.</span>
        <Button onClick={onAgain}>Check again</Button>
      </div>
    </div>
  );
}
