import { useState } from 'react';
import { orgApi, orgError, type Org } from '../../lib/orgApi';
import type { UnifiedVerificationRecord } from '../../types/security';
import { RiskScorePill, VerificationStatusBadge } from '../StatusBadge';
import { AlertCircle, ShieldCheck } from '../ui/icons';
import { Button, Card, CardHeader, EmptyState, Notice, SegmentedControl } from '../ui/primitives';
import { LoadGate, Pager, dayTime, useLoad } from './shared';

export function ChecksTab({ org, onOpenReport }: { org: Org; onOpenReport: (r: UnifiedVerificationRecord) => void }) {
  const [page, setPage] = useState(0);
  const [type, setType] = useState<'' | 'document' | 'qr' | 'url'>('');
  const { data, error, reload } = useLoad(() => orgApi.checks(org.id, { page, type }), [org.id, page, type]);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem(orgError(e));
    } finally {
      setBusy(null);
    }
  };

  if (!data) return <LoadGate error={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      {data.sharing !== null && (
        <Card>
          <CardHeader
            title={data.sharing ? 'You are sharing your checks' : 'Your checks are private'}
            description={
              data.sharing
                ? 'New checks you make appear here with their full reports. If you stop, the ones you shared disappear from this page.'
                : 'Share the checks you make from now on, with their full reports. Earlier checks stay private.'
            }
            action={
              <Button size="sm" variant={data.sharing ? 'secondary' : 'primary'} loading={busy === 'share'} onClick={() => void run('share', async () => { await orgApi.setSharing(org.id, !data.sharing); reload(); })}>
                {data.sharing ? 'Stop sharing' : 'Share my checks'}
              </Button>
            }
          />
        </Card>
      )}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <CardHeader title="Team checks" />
          <SegmentedControl
            label="Type"
            value={type || 'all'}
            onChange={(v) => { setPage(0); setType(v === 'all' ? '' : v); }}
            options={[{ value: 'all', label: 'All' }, { value: 'document', label: 'Documents' }, { value: 'qr', label: 'QR codes' }, { value: 'url', label: 'Links' }]}
          />
        </div>
        {data.checks.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No shared checks" description="Checks appear here when team members choose to share them." />
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {data.checks.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => void run(c.id, async () => onOpenReport(await orgApi.check(org.id, c.id)))}
                  className="w-full py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-start hover:bg-sunken disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block text-sm font-medium text-ink wrap-anywhere">{c.title}</span>
                    <span className="block text-xs text-ink-muted wrap-anywhere">{c.checkedBy} · {dayTime(c.createdAtIso)}</span>
                  </span>
                  <VerificationStatusBadge status={c.verificationStatus} />
                  <RiskScorePill score={c.riskScore} classification={c.riskClassification} compact />
                </button>
              </li>
            ))}
          </ul>
        )}
        <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
      </Card>
    </div>
  );
}
