/** What someone without an account sees when they open a shared report link: the report and nothing else. */
import type { UnifiedVerificationRecord } from '../types/security';
import { ReportDetailView } from './ReportDetailView';
import { LogoMark } from './shell/Shell';
import { LogIn } from './ui/icons';
import { Button, Notice } from './ui/primitives';

export function SharedReportPage({ record, loading, error, onSignIn }: {
  record: UnifiedVerificationRecord | null;
  loading: boolean;
  error: string | null;
  onSignIn: () => void;
}) {
  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="border-b border-line bg-surface print:hidden">
        <div className="max-w-5xl mx-auto h-16 px-4 sm:px-6 flex items-center justify-between gap-3">
          <a href="/" className="flex items-center gap-2 font-semibold"><LogoMark /> ChekueIT</a>
          <Button size="sm" icon={LogIn} onClick={onSignIn}>Sign in</Button>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 print:p-0">
        {error && <Notice tone="critical">{error}</Notice>}
        {loading && <p role="status" className="p-12 text-center text-sm text-ink-muted">Loading the shared report…</p>}
        {!loading && record && <ReportDetailView record={record} />}
      </main>
    </div>
  );
}
