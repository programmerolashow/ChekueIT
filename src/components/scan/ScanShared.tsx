import { ResultPrompt } from '../feedback/prompts';
import { useId, useRef, useState, type ReactNode } from 'react';
import { draftFromRecord } from '../../lib/reportDraft';
import { explainFindings } from '../../shared/destination';
import type { ScoreFactor, UnifiedVerificationRecord, UrlAnalysisReport } from '../../types/security';
import { DestinationPanel, destinationOf, LegitimateWebsite } from '../destination/DestinationPanel';
import { ReportPrompt } from '../community/ReportPrompt';
import { RiskMeterLarge, VerificationStatusBadge } from '../StatusBadge';
import { ArrowRight, ChevronDown, RefreshCw, Upload, type IconComponent } from '../ui/icons';
import { Button, Card, cx } from '../ui/primitives';

/* -------------------------------------------------------------- Dropzone */

/**
 * File picker that is a big tap target on phones (opens the native picker,
 * which offers camera / photos / files) and a drag-and-drop zone on desktop.
 */
export function Dropzone({
  accept,
  multiple,
  onFiles,
  busy,
  icon: Icon = Upload,
  title,
  hint,
  capture,
  compact,
}: {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  busy?: boolean;
  icon?: IconComponent;
  title: ReactNode;
  hint?: ReactNode;
  /** Ask mobile browsers to open the rear camera directly. */
  capture?: boolean;
  compact?: boolean;
}) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (busy) return;
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length) onFiles(files);
      }}
      className={cx(
        'flex flex-col items-center justify-center text-center rounded-2xl border-2 border-dashed cursor-pointer transition-colors',
        compact ? 'px-4 py-6' : 'px-5 py-9 sm:py-12',
        dragging ? 'border-brand bg-brand-soft' : 'border-line-strong bg-raised hover:bg-sunken active:bg-sunken',
        busy && 'pointer-events-none opacity-70'
      )}
    >
      <input
        id={id}
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        {...(capture ? { capture: 'environment' as const } : {})}
        className="sr-only"
        disabled={busy}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // Reset so picking the same file again still fires onChange.
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
      <span className={cx('rounded-full bg-surface border border-line flex items-center justify-center mb-3', compact ? 'size-11' : 'size-14')}>
        <Icon weight={dragging ? 'bold' : 'outline'} className={cx('text-brand', compact ? 'size-5' : 'size-6')} />
      </span>
      <span className="text-[15px] font-medium text-ink">{title}</span>
      {hint && <span className="text-[13px] text-ink-muted mt-1 max-w-sm">{hint}</span>}
    </label>
  );
}

/* --------------------------------------------------------- Context fields */

/**
 * Optional context inputs, collapsed by default so the primary action stays
 * above the fold on phones. Shows a count of filled fields when collapsed.
 */
export function ContextDisclosure({
  title = 'Add context',
  description,
  filledCount,
  defaultOpen,
  children,
}: {
  title?: string;
  description: string;
  filledCount: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const panelId = useId();
  return (
    <div className="rounded-2xl border border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-3 px-4 min-h-14 py-2.5 text-start"
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-sm font-medium text-ink">
            {title}
            <span className="text-xs font-normal text-ink-faint">Optional</span>
            {filledCount > 0 && (
              <span className="inline-flex items-center h-5 px-2 rounded-full bg-brand-soft text-brand-soft-ink text-[11px] font-medium">
                {filledCount} set
              </span>
            )}
          </span>
          <span className="block text-[13px] text-ink-muted mt-0.5 leading-5">{description}</span>
        </span>
        <ChevronDown className={cx('size-5 text-ink-faint shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div id={panelId} className="px-4 pb-4 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {children}
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------- Result card */

const SEVERITY_DOT: Record<ScoreFactor['severity'], string> = {
  info: 'bg-ink-faint',
  low: 'bg-risk-low',
  medium: 'bg-risk-elevated',
  high: 'bg-risk-high',
  critical: 'bg-risk-critical',
};

/**
 * The verdict at a glance: status, score meter, summary and the top reasons.
 * Used inline after every scan; the full forensic report sits behind a button.
 */
export function ScanResultCard({
  record,
  onOpenReport,
  onReset,
  resetLabel = 'Check another',
  onRecheck,
  rechecking,
}: {
  record: UnifiedVerificationRecord;
  onOpenReport?: () => void;
  onReset?: () => void;
  resetLabel?: string;
  onRecheck?: () => void;
  rechecking?: boolean;
}) {
  const link = 'redirectChain' in record.reportPayload ? (record.reportPayload as UrlAnalysisReport) : null;
  const findings = link ? explainFindings(link.scoreFactors, 3) : [];
  const factors = [...(record.reportPayload.scoreFactors ?? [])]
    .filter((f) => f.impact > 0)
    .sort((a, b) => b.impact - a.impact)
    .slice(0, 3);
  const actions = record.reportPayload.recommendedActions?.slice(0, 2) ?? [];

  return (
    <Card as="article" className="space-y-5" padded>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <VerificationStatusBadge status={record.verificationStatus} />
          <h2 className="text-[17px] font-semibold text-ink break-all leading-snug">{record.subjectTitle}</h2>
          <p className="text-xs font-mono text-ink-faint">{record.referenceId}</p>
        </div>
        <div className="shrink-0 w-28 sm:w-36">
          <RiskMeterLarge score={record.riskScore} classification={record.riskClassification} />
        </div>
      </div>

      <p className="text-sm text-ink leading-6">{record.summary}</p>

      {link && <LegitimateWebsite destination={destinationOf(link)} />}

      <ReportPrompt draft={draftFromRecord(record)} />

      {link && <DestinationPanel report={link} isQr={record.type === 'qr'} onRecheck={onRecheck} rechecking={rechecking} />}

      {link && findings.length > 0 && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-ink-faint mb-2">What ChekueIT found, and why it matters</h3>
          <ul className="space-y-3">
            {findings.map((f) => (
              <li key={f.title} className="flex items-start gap-2.5">
                <span className={cx('size-2 rounded-full mt-1.5 shrink-0', SEVERITY_DOT[f.severity])} aria-hidden="true" />
                <span className="min-w-0 text-[13px] leading-5">
                  <span className="block text-sm text-ink">
                    {f.title} <span className="text-xs text-ink-faint">({f.strength === 'confirmed' ? 'confirmed by a security source' : 'warning sign'})</span>
                  </span>
                  <span className="block text-ink-muted wrap-break-word">{f.evidence}</span>
                  <span className="block text-ink mt-0.5">{f.why}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!link && factors.length > 0 && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-ink-faint mb-2">Main reasons</h3>
          <ul className="space-y-2">
            {factors.map((f, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className={cx('size-2 rounded-full mt-1.5 shrink-0', SEVERITY_DOT[f.severity])} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="text-sm text-ink">{f.factor}</span>
                  <span className="block text-[13px] text-ink-muted leading-5 wrap-break-word">{f.evidence}</span>
                </span>
                <span className="ms-auto ps-2 text-xs font-mono tabular-nums text-ink-faint shrink-0">+{f.impact}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {actions.length > 0 && (
        <div className="rounded-2xl bg-sunken px-4 py-3">
          <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-ink-faint mb-1.5">What to do</h3>
          <ul className="space-y-1 text-[13px] text-ink leading-5 list-disc ps-4">
            {actions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      <span hidden data-result-ready />
      <ResultPrompt verificationId={record.id} />

      {(onOpenReport || onReset) && (
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
          {onReset && (
            <Button variant="secondary" icon={RefreshCw} onClick={onReset} block className="sm:w-auto">
              {resetLabel}
            </Button>
          )}
          {onOpenReport && (
            <Button variant="primary" iconRight={ArrowRight} onClick={onOpenReport} block className="sm:w-auto">
              Full forensic report
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

/** Progress copy for long-running analysis, so users know it hasn't stalled. */
export function AnalysisProgress({ steps }: { steps: string[] }) {
  return (
    <div className="rounded-2xl border border-line bg-raised px-4 py-4" role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full rounded-full bg-brand opacity-60 animate-ping" />
          <span className="relative inline-flex size-2.5 rounded-full bg-brand" />
        </span>
        <span className="text-sm font-medium text-ink">Analysing…</span>
      </div>
      <ul className="mt-2.5 space-y-1 ps-5.5">
        {steps.map((s) => (
          <li key={s} className="text-[13px] text-ink-muted">
            {s}
          </li>
        ))}
      </ul>
    </div>
  );
}
