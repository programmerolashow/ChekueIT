import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import type { UnifiedVerificationRecord } from '../../types/security';
import type { IconComponent } from '../ui/icons';
import { Card, Notice, PageHeader } from '../ui/primitives';
import { ScanResultCard } from './ScanShared';

/** A panel stores how to repeat its last check here, for "Check again" on the result. */
export type RecheckRef = MutableRefObject<(() => Promise<void>) | null>;

/**
 * Layout shared by the Documents / QR / Links screens.
 * Phones: one column, form first, result replaces the form (the form stays
 * mounted, so context typed earlier survives "Check another").
 * Desktop: form beside a short "what we check" panel.
 */
export function ScanPage({
  title,
  description,
  checks,
  renderPanel,
  onSelectReport,
  resetLabel,
}: {
  title: string;
  description: string;
  checks: Array<{ icon: IconComponent; title: string; text: string }>;
  renderPanel: (onResult: (r: UnifiedVerificationRecord) => void, recheck: RecheckRef) => ReactNode;
  onSelectReport: (r: UnifiedVerificationRecord) => void;
  resetLabel: string;
}) {
  const [result, setResult] = useState<UnifiedVerificationRecord | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [recheckError, setRecheckError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const recheck: RecheckRef = useRef(null);

  const checkAgain = async () => {
    if (!recheck.current || rechecking) return;
    setRechecking(true);
    setRecheckError(null);
    try {
      await recheck.current();
    } catch (e) {
      setRecheckError(e instanceof Error ? e.message : 'The check could not be repeated.');
    } finally {
      setRechecking(false);
    }
  };

  useEffect(() => {
    if (result) {
      resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      resultRef.current?.focus({ preventScroll: true });
    }
  }, [result]);

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader title={title} description={description} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        <div className="lg:col-span-7 xl:col-span-8 min-w-0">
          {result && (
            <div ref={resultRef} tabIndex={-1} className="focus:outline-none scroll-mt-20" aria-live="polite">
              {recheckError && <Notice tone="critical" className="mb-3">{recheckError}</Notice>}
              <ScanResultCard
                record={result}
                onOpenReport={() => onSelectReport(result)}
                onReset={() => {
                  setRecheckError(null);
                  setResult(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                resetLabel={resetLabel}
                onRecheck={recheck.current ? () => void checkAgain() : undefined}
                rechecking={rechecking}
              />
            </div>
          )}
          <div hidden={Boolean(result)}>
            <Card>{renderPanel(setResult, recheck)}</Card>
          </div>
        </div>

        <aside className="hidden lg:block lg:col-span-5 xl:col-span-4">
          <Card className="space-y-4">
            <h2 className="text-[13px] font-medium uppercase tracking-[0.08em] text-ink-faint">What we check</h2>
            <ul className="space-y-4">
              {checks.map(({ icon: Icon, title: t, text }) => (
                <li key={t} className="flex gap-3">
                  <span className="size-9 rounded-full bg-sunken flex items-center justify-center shrink-0">
                    <Icon className="size-4.5 text-ink-muted" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{t}</span>
                    <span className="block text-[13px] text-ink-muted leading-5 mt-0.5">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </aside>
      </div>
    </div>
  );
}
