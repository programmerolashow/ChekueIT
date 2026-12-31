import type { GuardUsage } from '../../../../src/shared/browserGuard.ts';
import { useState } from 'react';
import { Badge, Button, Card, cx, Notice } from '../../../../src/components/ui/primitives';
import { ArrowUpRight, LogOut } from '../../../../src/components/ui/icons';
import { page } from '../config.ts';
import { ask, day, openTab, useAction, type GuardState } from './common.tsx';

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between gap-3 text-[13px]"><span className="text-ink-muted">{label}</span><span className="tabular-nums text-ink">{limit === null ? `${used} used, no limit` : `${Math.max(0, limit - used)} of ${limit} left`}</span></div>
      {limit !== null && <div className="h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden="true"><div className={cx('h-full rounded-full', pct >= 80 ? 'bg-risk-elevated' : 'bg-brand')} style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}
export function Allowance({ usage, automatic }: { usage: GuardUsage | null; automatic: boolean }) {
  if (!usage) return null;
  return (
    <Card padded={false} className="space-y-3 p-4">
      <h2 className="text-[15px] font-semibold text-ink">Left on your plan</h2>
      <Meter label="Checks" used={usage.checks.used} limit={usage.checks.limit} />
      <Meter label="Sentry messages" used={usage.sentry.used} limit={usage.sentry.limit} />
      <p className="text-xs leading-5 text-ink-faint">{`Shared with the ChekueIT website. Starts again on ${day(usage.checks.resetsAtIso)}.${automatic ? ` Automatic website checks do not use it: ${usage.siteChecks.used} of ${usage.siteChecks.limit} today.` : ''}`}</p>
    </Card>
  );
}

export function Account({ guard }: { guard: GuardState }) {
  const [sure, setSure] = useState(false);
  const { busy, error, run } = useAction();
  const a = guard.snapshot?.data;
  if (!a) return null;
  return (
    <div className="space-y-4">
      <Card padded={false} className="space-y-3 p-4">
        <div><p className="text-[15px] font-semibold text-ink wrap-anywhere">{a.account.name}</p><p className="text-[13px] text-ink-muted wrap-anywhere">{a.account.email}</p></div>
        <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
          <div className="min-w-0">
            <p className="text-sm text-ink">{a.access.teamName ? `${a.access.planName}, through ${a.access.teamName}` : a.access.planName}</p>
            {a.access.periodEndIso && <p className="text-xs text-ink-faint">{`${a.access.endsThen ? 'Ends' : 'Renews'} on ${day(a.access.periodEndIso)}`}</p>}
          </div>
          <Badge tone={a.access.allowed ? 'low' : 'neutral'}>{a.access.allowed ? 'Full protection' : 'Basic protection'}</Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" iconRight={ArrowUpRight} onClick={() => openTab(page('dashboard'))}>Open ChekueIT</Button>
          <Button size="sm" iconRight={ArrowUpRight} onClick={() => openTab(page('billing'))}>{a.access.allowed ? 'Manage plan' : 'View plans'}</Button>
        </div>
      </Card>
      <Allowance usage={a.usage} automatic={a.access.allowed} />
      <Card padded={false} className="space-y-3 p-4">
        <h2 className="text-[15px] font-semibold text-ink">This browser</h2>
        {error && <Notice tone="elevated">{error}</Notice>}
        {sure ? (
          <>
            <p className="text-[13px] leading-5 text-ink-muted">Protection stops here until you connect again. Your ChekueIT account and plan stay as they are.</p>
            <div className="flex gap-2">
              <Button size="sm" variant="danger" loading={busy} onClick={() => void run(async () => {
                const r = await ask<{ revoked: boolean }>({ type: 'disconnect' });
                // Without the server's answer the old key would still work: send them where it can be ended.
                if (!r.revoked) openTab(page('extension'));
              })}>Disconnect</Button>
              <Button size="sm" onClick={() => setSure(false)}>Cancel</Button>
            </div>
          </>
        ) : <Button size="sm" icon={LogOut} onClick={() => setSure(true)}>Disconnect this browser</Button>}
      </Card>
    </div>
  );
}
