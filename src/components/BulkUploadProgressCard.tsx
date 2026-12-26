import type { BulkVerificationJob, UnifiedVerificationRecord } from '../types/security';
import { RiskScorePill } from './StatusBadge';
import { AlertCircle, CheckCircle2, ChevronRight, Layers, Loader2, X } from './ui/icons';
import { Card, cx, IconButton } from './ui/primitives';

/**
 * Live progress for background batches (documents or links). Renders nothing
 * when no batch exists. Each finished item links to its report.
 */
export function BulkUploadProgressCard({
  jobs,
  onDismissJob,
  onSelectReport,
}: {
  jobs: BulkVerificationJob[];
  onDismissJob: (jobId: string) => void;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
}) {
  if (jobs.length === 0) return null;

  return (
    <section aria-label="Batch verification progress" className="space-y-3">
      {jobs.map((job) => {
        const total = job.items.length;
        const done = job.items.filter((i) => i.status === 'completed').length;
        const failed = job.items.filter((i) => i.status === 'failed').length;
        const running = job.status === 'running';
        const pct = total ? Math.round(((done + failed) / total) * 100) : 0;
        const flagged = job.items.filter((i) => i.record && i.record.riskScore >= 60).length;

        return (
          <Card key={job.id} padded={false} as="article">
            <div className="flex items-start gap-3 p-4">
              <span className="size-10 rounded-full bg-sunken flex items-center justify-center shrink-0">
                {running ? <Loader2 className="size-5 text-brand" /> : <Layers className="size-5 text-ink-muted" />}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-ink">{job.kind === 'document' ? 'Document batch' : 'Link batch'}</h3>
                <p className="text-[13px] text-ink-muted mt-0.5" aria-live="polite">
                  {running
                    ? `${done + failed} of ${total} checked`
                    : `Finished: ${done} checked${failed ? `, ${failed} failed` : ''}${flagged ? `, ${flagged} high risk` : ''}`}
                </p>
              </div>
              {!running && <IconButton icon={X} size="sm" label="Dismiss batch" onClick={() => onDismissJob(job.id)} />}
            </div>

            <div className="px-4">
              <div
                className="h-1.5 rounded-full bg-sunken overflow-hidden"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                aria-label={`${pct}% complete`}
              >
                <div className={cx('h-full rounded-full transition-[width] duration-500', failed && !running ? 'bg-risk-elevated' : 'bg-brand')} style={{ width: `${pct}%` }} />
              </div>
            </div>

            <ul className="mt-3 border-t border-line divide-y divide-line max-h-80 overflow-y-auto">
              {job.items.map((item) => {
                const clickable = Boolean(item.record);
                const content = (
                  <>
                    <span className="shrink-0">
                      {item.status === 'completed' ? (
                        <CheckCircle2 weight="bold" className="size-4.5 text-risk-low" />
                      ) : item.status === 'failed' ? (
                        <AlertCircle weight="bold" className="size-4.5 text-risk-critical" />
                      ) : item.status === 'processing' ? (
                        <Loader2 className="size-4.5 text-brand" />
                      ) : (
                        <span className="block size-4.5 rounded-full border-2 border-line-strong" aria-hidden="true" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-ink truncate">{item.title}</span>
                      {item.error && <span className="block text-xs text-risk-critical-ink truncate">{item.error}</span>}
                      {item.status === 'pending' && <span className="block text-xs text-ink-faint">Waiting</span>}
                    </span>
                    {item.record && <RiskScorePill score={item.record.riskScore} classification={item.record.riskClassification} compact />}
                    {clickable && <ChevronRight className="size-4 text-ink-faint shrink-0" />}
                  </>
                );
                return (
                  <li key={item.id}>
                    {clickable ? (
                      <button
                        type="button"
                        onClick={() => item.record && onSelectReport(item.record)}
                        className="w-full flex items-center gap-3 px-4 min-h-12 py-2 text-start hover:bg-sunken"
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-center gap-3 px-4 min-h-12 py-2">{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
    </section>
  );
}
