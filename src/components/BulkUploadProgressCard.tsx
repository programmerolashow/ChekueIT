import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  X,
} from 'lucide-react';
import type { BulkVerificationJob, UnifiedVerificationRecord } from '../types/security';

export function BulkUploadProgressCard({
  jobs,
  onDismissJob,
  onSelectReport,
}: {
  jobs: BulkVerificationJob[];
  onDismissJob: (jobId: string) => void;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
}) {
  const allItems = jobs.flatMap((j) => j.items);
  const processingCount = allItems.filter((i) => i.status === 'processing').length;
  const pendingCount = allItems.filter((i) => i.status === 'pending').length;
  const completedCount = allItems.filter((i) => i.status === 'completed').length;
  const failedCount = allItems.filter((i) => i.status === 'failed').length;

  if (jobs.length === 0) {
    return (
      <section className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Layers className="w-4 h-4 text-slate-400 shrink-0" />
          <div className="text-xs text-slate-600 dark:text-slate-400">
            <span className="font-semibold text-slate-900 dark:text-slate-100">Bulk Verification Queue:</span>{' '}
            Idle — select multiple files in Quick Scan or run a URL batch to track processing and pending uploads here.
          </div>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
          <span>0 processing</span>
          <span aria-hidden="true">·</span>
          <span>0 pending</span>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-live="polite"
      className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Bulk Verification Queue Status
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
          <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-semibold">
            {processingCount > 0 && <Loader2 className="w-3 h-3 animate-spin" />}
            {processingCount} processing
          </span>
          <span className="text-slate-600 dark:text-slate-400">{pendingCount} pending</span>
          <span className="text-emerald-700 dark:text-emerald-400">{completedCount} completed</span>
          {failedCount > 0 && (
            <span className="text-red-700 dark:text-red-400">{failedCount} failed</span>
          )}
        </div>
      </div>

      <div className="space-y-4">
        {jobs.map((job) => {
          const total = job.items.length;
          const finished = job.items.filter(
            (i) => i.status === 'completed' || i.status === 'failed'
          ).length;
          const jobProcessing = job.items.filter((i) => i.status === 'processing').length;
          const jobPending = job.items.filter((i) => i.status === 'pending').length;
          const jobFailed = job.items.filter((i) => i.status === 'failed').length;
          const pct = total > 0 ? Math.round((finished / total) * 100) : 0;
          const activeItem = job.items.find((i) => i.status === 'processing');

          return (
            <div
              key={job.id}
              className="p-4 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {job.status === 'running' ? (
                    <Loader2 className="w-4 h-4 text-blue-700 dark:text-blue-400 animate-spin shrink-0" />
                  ) : job.status === 'completed_with_errors' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {job.label}
                  </span>
                  <span className="text-[11px] font-mono uppercase px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 shrink-0">
                    {job.kind}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-xs font-mono tabular-nums shrink-0">
                  <span className="text-slate-700 dark:text-slate-200 font-semibold">
                    {finished}/{total} ({pct}%)
                  </span>
                  {job.status !== 'running' && (
                    <button
                      type="button"
                      onClick={() => onDismissJob(job.id)}
                      title="Dismiss completed batch"
                      className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded hover:bg-slate-200/70 dark:hover:bg-slate-800"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Progress Bar */}
              <div className="space-y-1.5">
                <div
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={job.label}
                  className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
                >
                  <div
                    className={`h-full transition-all duration-300 ${
                      job.status === 'running'
                        ? 'bg-blue-600'
                        : jobFailed > 0
                        ? 'bg-amber-600'
                        : 'bg-emerald-600'
                    }`}
                    style={{ width: `${Math.max(job.status === 'running' && pct === 0 ? 6 : pct, 0)}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="truncate">
                    {activeItem
                      ? `Currently processing: ${activeItem.title}`
                      : job.status === 'running'
                      ? 'Preparing next queued item...'
                      : jobFailed > 0
                      ? `Batch finished with ${jobFailed} failed item(s)`
                      : 'All queued items verified and saved to history'}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {jobProcessing} active · {jobPending} pending
                  </span>
                </div>
              </div>

              {/* Per-Item Live Queue Breakdown */}
              <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded divide-y divide-slate-100 dark:divide-slate-800/70 max-h-44 overflow-y-auto">
                {job.items.map((item) => (
                  <div
                    key={item.id}
                    className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {item.status === 'processing' && (
                        <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                      )}
                      {item.status === 'pending' && (
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      {item.status === 'completed' && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      )}
                      {item.status === 'failed' && (
                        <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                      )}
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {item.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      {item.status === 'processing' && (
                        <span className="font-mono text-[11px] text-blue-700 dark:text-blue-400 font-semibold">
                          PROCESSING
                        </span>
                      )}
                      {item.status === 'pending' && (
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          PENDING
                        </span>
                      )}
                      {item.status === 'failed' && (
                        <span
                          title={item.error}
                          className="font-mono text-[11px] text-red-700 dark:text-red-400 font-semibold"
                        >
                          FAILED
                        </span>
                      )}
                      {item.status === 'completed' && item.record && (
                        <button
                          type="button"
                          onClick={() => onSelectReport(item.record!)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          <span>{item.record.verificationStatus}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
