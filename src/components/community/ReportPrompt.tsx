import { startReport, type ReportDraft } from '../../lib/reportDraft';
import { ShieldAlert } from '../ui/icons';
import { Button, cx } from '../ui/primitives';

/** Shown with a risky result: one tap opens the scam report, already filled in. */
export function ReportPrompt({ draft, onStart, className }: { draft: ReportDraft | null; onStart?: () => void; className?: string }) {
  if (!draft) return null;
  return (
    <div className={cx('rounded-2xl bg-risk-critical-soft text-risk-critical-ink px-4 py-3 flex flex-wrap items-center justify-between gap-3 print:hidden', className)}>
      <div className="min-w-0 flex-1 basis-52 text-[13px] leading-5">
        <p className="font-semibold">Report this now</p>
        <p>This could be a scam. Your report helps us warn other people.</p>
      </div>
      <Button
        size="sm"
        variant="primary"
        icon={ShieldAlert}
        onClick={() => {
          startReport(draft);
          onStart?.();
        }}
      >
        Report scam
      </Button>
    </div>
  );
}
