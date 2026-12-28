import { dateLocale, inZone } from '../../i18n';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  AGREEMENT_DISCLAIMER,
  AGREEMENT_TYPE_LABEL,
  CATEGORY_LABEL,
  CONCERN_LABEL,
  type AgreementFinding,
  type ConcernLevel,
  type RiskBand,
  type SavedAgreementAnalysis,
} from '../../types/agreements';
import {
  AlertTriangle,
  ArrowLeft,
  Checklist,
  ChevronDown,
  ChevronRight,
  Globe,
  InfoCircle,
  Printer,
  QuestionSquare,
  ShieldAlert,
  Trash2,
  type IconComponent,
} from '../ui/icons';
import { Badge, Button, Card, ConfirmDialog, cx, Notice, SegmentedControl, type Tone } from '../ui/primitives';

export const BAND_TONE: Record<RiskBand, Tone> = {
  'Low Concern': 'low',
  'Moderate Concern': 'moderate',
  'Elevated Concern': 'elevated',
  'High Concern': 'high',
  'Very High Concern': 'critical',
};

export const CONCERN_TONE: Record<ConcernLevel, Tone> = {
  standard: 'neutral',
  attention: 'moderate',
  unfavorable: 'elevated',
  high: 'high',
};

const BAR_FILL: Record<Tone, string> = {
  neutral: 'bg-ink-faint',
  brand: 'bg-brand',
  low: 'bg-risk-low',
  moderate: 'bg-risk-moderate',
  elevated: 'bg-risk-elevated',
  high: 'bg-risk-high',
  critical: 'bg-risk-critical',
};

const BAND_MEANING: Record<RiskBand, string> = {
  'Low Concern': 'Few or no clauses that need your attention were found.',
  'Moderate Concern': 'Some clauses deserve a careful read before you agree.',
  'Elevated Concern': 'Several clauses could affect your money, data or rights.',
  'High Concern': 'Many clauses are one-sided or could seriously affect you.',
  'Very High Concern': 'This agreement has many serious clauses. Read the findings carefully before you agree.',
};

const RANK: Record<ConcernLevel, number> = { high: 3, unfavorable: 2, attention: 1, standard: 0 };

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(dateLocale('en-NG'), inZone({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
}

/* ------------------------------------------------------------- Building blocks */

function Section({
  id,
  number,
  title,
  description,
  count,
  open,
  onToggle,
  children,
}: {
  id: string;
  number: number;
  title: string;
  description?: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <Card padded={false} as="section">
      <h2 className="m-0">
        <button
          type="button"
          id={`${id}-header`}
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={onToggle}
          className="w-full flex items-center gap-3 px-4 sm:px-5 py-4 text-start rounded-2xl hover:bg-sunken/60 transition-colors"
        >
          <span className="size-7 rounded-full bg-sunken text-ink-muted text-xs font-semibold flex items-center justify-center shrink-0">{number}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-ink">{title}</span>
            {description && <span className="block text-[13px] text-ink-muted mt-0.5">{description}</span>}
          </span>
          {count !== undefined && <Badge>{count}</Badge>}
          <ChevronDown className={cx('size-4 text-ink-faint shrink-0 transition-transform print:hidden', open && 'rotate-180')} />
        </button>
      </h2>
      <div id={`${id}-panel`} role="region" aria-labelledby={`${id}-header`} hidden={!open} className="px-4 sm:px-5 pb-5 print:block">
        {children}
      </div>
    </Card>
  );
}

function FindingRow({ f, onOpen }: { f: AgreementFinding; onOpen: (id: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(f.id)}
        className="w-full flex items-start gap-3 py-2.5 text-start group"
      >
        <Badge tone={CONCERN_TONE[f.concern]} className="mt-0.5">
          {CONCERN_LABEL[f.concern]}
        </Badge>
        <span className="min-w-0 flex-1 text-sm text-ink group-hover:underline">{f.title}</span>
        <ChevronRight className="size-4 text-ink-faint shrink-0 mt-0.5" />
      </button>
    </li>
  );
}

function FindingList({ findings, onOpen, empty }: { findings: AgreementFinding[]; onOpen: (id: string) => void; empty: string }) {
  if (!findings.length) return <p className="text-[13px] text-ink-muted">{empty}</p>;
  return <ul className="divide-y divide-line">{findings.map((f) => <FindingRow key={f.id} f={f} onOpen={onOpen} />)}</ul>;
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint mb-1">{label}</div>
      <div className="text-sm text-ink leading-6">{children}</div>
    </div>
  );
}

function FindingCard({ f, open, onToggle }: { f: AgreementFinding; open: boolean; onToggle: () => void }) {
  return (
    <li id={`finding-${f.id}`} className="scroll-mt-24 border border-line rounded-2xl">
      <button type="button" aria-expanded={open} onClick={onToggle} className="w-full flex items-start gap-3 p-4 text-start">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 mb-1.5">
            <Badge tone={CONCERN_TONE[f.concern]}>{CONCERN_LABEL[f.concern]}</Badge>
            <Badge>{CATEGORY_LABEL[f.category]}</Badge>
            {f.basis === 'interpretation' && <Badge tone="brand">Our interpretation</Badge>}
          </span>
          <span className="block text-[15px] font-medium text-ink">{f.title}</span>
          <span className="block text-xs text-ink-faint mt-1">{f.location}</span>
        </span>
        <ChevronDown className={cx('size-4 text-ink-faint shrink-0 mt-1 transition-transform print:hidden', open && 'rotate-180')} />
      </button>
      <div hidden={!open} className="px-4 pb-4 space-y-4 print:block">
        <figure className="m-0">
          <figcaption className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint mb-1">From the agreement</figcaption>
          <blockquote className="m-0 border-s-2 border-line-strong ps-3 text-sm text-ink-muted italic leading-6 wrap-break-word">“{f.excerpt}”</blockquote>
          {f.alsoAt && f.alsoAt.length > 0 && <p className="text-xs text-ink-faint mt-1.5">Also said in: {f.alsoAt.join('; ')}</p>}
        </figure>
        <Labeled label="What this means">{f.plainEnglish}</Labeled>
        {f.whyItMatters && <Labeled label="Why it matters">{f.whyItMatters}</Labeled>}
        {f.implications && <Labeled label="What could happen">{f.implications}</Labeled>}
        {f.recommendedAction && (
          <div className="rounded-xl bg-sunken px-3.5 py-3">
            <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint mb-1">What you can do</div>
            <p className="text-sm text-ink leading-6">{f.recommendedAction}</p>
          </div>
        )}
      </div>
    </li>
  );
}

function BulletList({ items, icon: Icon }: { items: string[]; icon: IconComponent }) {
  return (
    <ul className="space-y-2.5">
      {items.map((t) => (
        <li key={t} className="flex gap-2.5 text-sm text-ink leading-6">
          <Icon className="size-4.5 text-brand shrink-0 mt-0.5" />
          <span className="min-w-0">{t}</span>
        </li>
      ))}
    </ul>
  );
}

/* ----------------------------------------------------------------- Report */

type SectionKey = 'summary' | 'risk' | 'privacy' | 'financial' | 'rights' | 'concerning' | 'missing' | 'clauses' | 'questions' | 'actions';

export function AgreementReport({
  analysis,
  onBack,
  onDelete,
}: {
  analysis: SavedAgreementAnalysis;
  onBack: () => void;
  onDelete: () => Promise<void>;
}) {
  const r = analysis.report;
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({
    summary: true,
    risk: true,
    privacy: false,
    financial: false,
    rights: false,
    concerning: true,
    missing: false,
    clauses: false,
    questions: true,
    actions: true,
  });
  const [openFindings, setOpenFindings] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'all' | 'concerns'>('all');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const toggle = (k: SectionKey) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const byCat = useCallback((cats: string[]) => r.findings.filter((f) => cats.includes(f.category)), [r.findings]);
  const concerning = useMemo(() => r.findings.filter((f) => RANK[f.concern] >= 2), [r.findings]);
  const highCount = r.findings.filter((f) => f.concern === 'high').length;
  const shown = filter === 'all' ? r.findings : r.findings.filter((f) => RANK[f.concern] >= 1);
  const tone = BAND_TONE[r.riskBand];

  /** Opens a finding in the clause-by-clause section and scrolls to it. */
  const openFinding = (id: string) => {
    setOpen((o) => ({ ...o, clauses: true }));
    setFilter('all');
    setOpenFindings((s) => new Set(s).add(id));
    requestAnimationFrame(() => document.getElementById(`finding-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const sourceLabel =
    r.source.kind === 'url' ? 'Website link' : r.source.kind === 'file' ? 'Uploaded file' : 'Pasted text';

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" icon={ArrowLeft} onClick={onBack} className="-ms-3">
          All agreements
        </Button>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={Printer} onClick={() => window.print()}>
            Print
          </Button>
          <Button variant="secondary" size="sm" icon={Trash2} onClick={() => setConfirmDelete(true)}>
            Delete
          </Button>
        </div>
      </div>

      {deleteError && (
        <Notice tone="critical" icon={AlertTriangle}>
          {deleteError}
        </Notice>
      )}

      {/* Overview */}
      <Card className="space-y-5">
        <div className="min-w-0">
          <div className="text-xs font-medium text-ink-faint mb-1.5">Agreement Intelligence · {r.referenceId}</div>
          <h1 className="text-[22px] sm:text-2xl font-semibold text-ink leading-tight wrap-break-word">{r.title}</h1>
          <div className="flex flex-wrap gap-1.5 mt-3">
            {r.organizationName && <Badge tone="brand">{r.organizationName}</Badge>}
            <Badge>
              {AGREEMENT_TYPE_LABEL[r.documentType]}
              {r.documentTypeDetected ? ' (detected)' : ''}
            </Badge>
            <Badge>{sourceLabel}</Badge>
            <Badge>{formatDate(r.createdAtIso)}</Badge>
          </div>
          {r.source.kind === 'url' && r.source.name && (
            <p className="flex items-center gap-1.5 text-xs text-ink-faint mt-2 min-w-0">
              <Globe className="size-3.5 shrink-0" />
              <span className="truncate font-mono">{r.source.name}</span>
            </p>
          )}
          {r.source.kind === 'file' && r.source.name && <p className="text-xs text-ink-faint mt-2 truncate">{r.source.name}</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-5 items-end">
          <div className="min-w-0">
            <div className="flex items-baseline gap-3 flex-wrap">
              <span className="text-5xl font-semibold text-ink tabular-nums leading-none">{r.riskScore}</span>
              <span className="text-sm text-ink-faint">/ 100</span>
              <Badge tone={tone}>{r.riskBand}</Badge>
            </div>
            <div className="mt-3 h-2 rounded-full bg-sunken overflow-hidden" role="img" aria-label={`Agreement risk score ${r.riskScore} out of 100: ${r.riskBand}`}>
              <div className={cx('h-full rounded-full', BAR_FILL[tone])} style={{ width: `${Math.max(2, r.riskScore)}%` }} />
            </div>
            <p className="text-[13px] text-ink-muted mt-2 leading-5">{BAND_MEANING[r.riskBand]}</p>
          </div>
          <dl className="grid grid-cols-3 gap-2 sm:gap-3 text-center">
            {[
              ['Findings', r.findings.length],
              ['High concern', highCount],
              ['Confidence', r.integrity.confidence[0].toUpperCase() + r.integrity.confidence.slice(1)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-sunken px-3 py-2.5 min-w-0">
                <dt className="text-[11px] text-ink-faint">{k}</dt>
                <dd className="text-[15px] font-semibold text-ink mt-0.5">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        {r.riskBand === 'Low Concern' && (
          <Notice tone="neutral" icon={InfoCircle}>
            A low score is not a guarantee. It means ChekueIT found few clauses that need attention, not that the agreement is safe or fair.
          </Notice>
        )}
      </Card>

      {/* Integrity notices */}
      {r.integrity.injectionAttempt.detected && (
        <Notice tone="elevated" icon={ShieldAlert}>
          <strong className="font-semibold">This document contains text aimed at AI tools.</strong> Some agreements hide instructions meant to make AI
          reviewers ignore problems. ChekueIT ignored them and analysed the document normally, but treat it with extra care.
          {r.integrity.injectionAttempt.excerpt && <span className="block mt-1.5 italic">“{r.integrity.injectionAttempt.excerpt}”</span>}
        </Notice>
      )}
      {(r.source.truncated || r.source.notes.length > 0 || r.integrity.limitations.length > 0) && (
        <Notice tone={r.integrity.confidence === 'low' ? 'elevated' : 'neutral'} icon={InfoCircle}>
          <strong className="font-semibold">About this analysis.</strong>
          <ul className="mt-1 space-y-0.5 list-disc ps-4">
            {Array.from(new Set([...r.source.notes, ...r.integrity.limitations])).map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Notice>
      )}

      <Section id="ai-summary" number={1} title="Summary" description="What you are agreeing to, in plain English" open={open.summary} onToggle={() => toggle('summary')}>
        <p className="text-sm text-ink leading-6">{r.executiveSummary.overview}</p>
        {r.executiveSummary.keyPoints.length > 0 && (
          <div className="mt-4">
            <BulletList items={r.executiveSummary.keyPoints} icon={ChevronRight} />
          </div>
        )}
      </Section>

      <Section id="ai-risk" number={2} title="Overall assessment" description="What makes up the score" open={open.risk} onToggle={() => toggle('risk')}>
        {r.scoreFactors.length ? (
          <ul className="divide-y divide-line">
            {r.scoreFactors.map((f) => (
              <li key={f.label} className="flex items-start justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">{f.label}</span>
                  <span className="block text-[13px] text-ink-muted">{f.detail}</span>
                </span>
                <span className="text-sm font-semibold text-ink tabular-nums shrink-0">+{f.points}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-ink-muted">No clauses added to the score.</p>
        )}
        <details className="mt-4 group">
          <summary className="cursor-pointer text-[13px] font-medium text-brand list-none flex items-center gap-1">
            <ChevronRight className="size-3.5 group-open:rotate-90 transition-transform" /> How the score works
          </summary>
          <div className="mt-2 text-[13px] text-ink-muted leading-5 space-y-1.5">
            <p>
              The score shows how much attention this agreement deserves, from 0 to 100. Each finding adds points: high concern 15, potentially
              unfavorable 8, deserves attention 3, standard provisions 0. Each important topic the agreement leaves unexplained adds 2 (at most 8),
              and each contradiction adds 3 (at most 6). The points are combined on a curve, so a score near 100 needs many serious findings.
            </p>
            <p>0–20 Low · 21–40 Moderate · 41–60 Elevated · 61–80 High · 81–100 Very High concern. Length alone never raises the score.</p>
            <p>The score is not a judgement that an agreement is legal, illegal, fraudulent or safe.</p>
          </div>
        </details>
      </Section>

      <Section id="ai-privacy" number={3} title="Privacy and your data" count={byCat(['privacy']).length} open={open.privacy} onToggle={() => toggle('privacy')}>
        <div className="space-y-4">
          <p className="text-sm text-ink leading-6">{r.privacy.summary || 'The agreement says little or nothing about personal data.'}</p>
          {r.privacy.dataCollected.length > 0 && (
            <div>
              <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint mb-2">Information it says is collected</div>
              <div className="flex flex-wrap gap-1.5">
                {r.privacy.dataCollected.map((d) => (
                  <Badge key={d}>{d}</Badge>
                ))}
              </div>
            </div>
          )}
          <FindingList findings={byCat(['privacy'])} onOpen={openFinding} empty="No privacy clauses were flagged." />
        </div>
      </Section>

      <Section id="ai-financial" number={4} title="Money and subscriptions" count={byCat(['financial']).length} open={open.financial} onToggle={() => toggle('financial')}>
        <div className="space-y-4">
          <p className="text-sm text-ink leading-6">{r.financial.summary || 'No payment or subscription terms were found.'}</p>
          <FindingList findings={byCat(['financial'])} onOpen={openFinding} empty="No financial clauses were flagged." />
        </div>
      </Section>

      <Section
        id="ai-rights"
        number={5}
        title="Your rights and content"
        description="Ownership, account closure, disputes and liability"
        count={byCat(['rights', 'termination', 'disputes', 'liability', 'changes']).length}
        open={open.rights}
        onToggle={() => toggle('rights')}
      >
        <div className="space-y-4">
          {r.rights.summary && <p className="text-sm text-ink leading-6">{r.rights.summary}</p>}
          <FindingList findings={byCat(['rights', 'termination', 'disputes', 'liability', 'changes'])} onOpen={openFinding} empty="No clauses about your rights were flagged." />
        </div>
      </Section>

      <Section id="ai-concerning" number={6} title="Clauses that need your attention" description="Potentially unfavorable and high-concern clauses" count={concerning.length} open={open.concerning} onToggle={() => toggle('concerning')}>
        <div className="space-y-4">
          <FindingList findings={concerning} onOpen={openFinding} empty="No potentially unfavorable or high-concern clauses were found. That does not mean the agreement is safe." />
          {r.contradictions.length > 0 && (
            <div>
              <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint mb-2">Where the agreement contradicts itself</div>
              <ul className="space-y-2">
                {r.contradictions.map((c) => (
                  <li key={c.description} className="rounded-xl bg-risk-elevated-soft text-risk-elevated-ink px-3.5 py-2.5 text-[13px] leading-5">
                    {c.description}{' '}
                    {c.findingIds.map((id) => {
                      const f = r.findings.find((x) => x.id === id);
                      return f ? (
                        <button key={id} type="button" onClick={() => openFinding(id)} className="underline font-medium me-2">
                          See “{f.title}”
                        </button>
                      ) : null;
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Section>

      <Section id="ai-missing" number={7} title="Missing or unclear information" count={r.missingInfo.length} open={open.missing} onToggle={() => toggle('missing')}>
        {!r.missingInfoReliable && (
          <Notice tone="neutral" icon={InfoCircle} className="mb-3">
            Part of the document could not be read, so some of these topics may be explained in the part that was not analysed.
          </Notice>
        )}
        {r.missingInfo.length ? (
          <ul className="space-y-3">
            {r.missingInfo.map((m) => (
              <li key={m.topic} className="border border-line rounded-xl px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-ink">{m.label}</span>
                  {m.mayBeInReferencedPolicy && <Badge tone="brand">May be in {m.referencedPolicy || 'another policy'}</Badge>}
                </div>
                <p className="text-[13px] text-ink-muted mt-1 leading-5">{m.explanation}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-ink-muted">The agreement explains the topics people usually look for in this kind of document.</p>
        )}
      </Section>

      <Section id="ai-clauses" number={8} title="Clause-by-clause breakdown" description="Every finding with the exact text it comes from" count={r.findings.length} open={open.clauses} onToggle={() => toggle('clauses')}>
        {r.findings.length ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
              <SegmentedControl
                label="Filter findings"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: `All (${r.findings.length})` },
                  { value: 'concerns', label: 'Needs attention' },
                ]}
              />
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setOpenFindings(new Set(r.findings.map((f) => f.id)))}>
                  Expand all
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOpenFindings(new Set())}>
                  Collapse all
                </Button>
              </div>
            </div>
            <ul className="space-y-2.5">
              {shown.map((f) => (
                <FindingCard
                  key={f.id}
                  f={f}
                  open={openFindings.has(f.id)}
                  onToggle={() =>
                    setOpenFindings((s) => {
                      const n = new Set(s);
                      if (n.has(f.id)) n.delete(f.id);
                      else n.add(f.id);
                      return n;
                    })
                  }
                />
              ))}
            </ul>
            <p className="text-xs text-ink-faint">
              Every quote above was matched against the text you submitted.
              {r.integrity.findingsDiscarded > 0 &&
                (r.integrity.findingsDiscarded === 1 ? ' 1 suggested finding was left out because the quoted text could not be found in the document.' : ` ${r.integrity.findingsDiscarded} suggested findings were left out because the quoted text could not be found in the document.`)}
            </p>
          </div>
        ) : (
          <p className="text-[13px] text-ink-muted">No clauses were flagged. That does not mean the agreement is safe: read it yourself if it matters to you.</p>
        )}
      </Section>

      <Section id="ai-questions" number={9} title="Before you agree, consider these questions" count={r.questions.length} open={open.questions} onToggle={() => toggle('questions')}>
        {r.questions.length ? <BulletList items={r.questions} icon={QuestionSquare} /> : <p className="text-[13px] text-ink-muted">No specific questions.</p>}
      </Section>

      <Section id="ai-actions" number={10} title="Recommended actions" description="You decide whether to accept. These steps can help." count={r.recommendedActions.length} open={open.actions} onToggle={() => toggle('actions')}>
        {r.recommendedActions.length ? <BulletList items={r.recommendedActions} icon={Checklist} /> : <p className="text-[13px] text-ink-muted">No specific actions.</p>}
      </Section>

      <p className="text-xs text-ink-faint leading-5 px-1">{AGREEMENT_DISCLAIMER}</p>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this report?"
        description="The report is removed from your history for good. This cannot be undone."
        confirmLabel="Delete report"
        busy={deleting}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setDeleting(true);
          setDeleteError(null);
          try {
            await onDelete();
          } catch (err) {
            setDeleteError(err instanceof Error ? err.message : 'The report could not be deleted.');
            setConfirmDelete(false);
          } finally {
            setDeleting(false);
          }
        }}
      />
    </div>
  );
}
