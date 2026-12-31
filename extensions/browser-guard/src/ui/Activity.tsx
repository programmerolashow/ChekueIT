/** Security activity: warnings on this device, and the account's latest checks. */
import { useEffect, useState } from 'react';
import { RiskScorePill } from '../../../../src/components/StatusBadge';
import { Badge, Button, Card, Notice } from '../../../../src/components/ui/primitives';
import { ArrowUpRight } from '../../../../src/components/ui/icons';
import type { RiskClassification } from '../../../../src/types/security.ts';
import { api } from '../api.ts';
import { page } from '../config.ts';
import { saveLocal, type GuardEvent } from '../state.ts';
import { Loading, message, openTab, time, useStored } from './common.tsx';

interface Item { id: string; type: string; title: string; score: number; classification: RiskClassification; status: string; atIso: string }
export const KIND: Record<GuardEvent['kind'], { label: string; tone: 'critical' | 'elevated' | 'neutral' }> = {
  download_stopped: { label: 'Download stopped', tone: 'critical' }, download_held: { label: 'Download held', tone: 'elevated' }, download_kept: { label: 'You kept it', tone: 'neutral' },
  stopped: { label: 'Stopped', tone: 'critical' }, paused: { label: 'Paused first', tone: 'elevated' }, warned: { label: 'Warned', tone: 'elevated' }, opened_anyway: { label: 'You opened it', tone: 'neutral' },
};
const TYPE: Record<string, string> = { url: 'Link', qr: 'QR code', document: 'Document' };

export function Activity() {
  const events = useStored<GuardEvent[]>('local', 'events');
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ history: Item[] }>('/history').then((r) => setItems(r.history), (e) => setError(message(e)));
  }, []);
  return (
    <div className="space-y-4">
      <Card padded={false} className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-ink">Warnings on this device</h2>
          {!!events?.length && <Button size="sm" variant="ghost" onClick={() => void saveLocal({ events: [] })}>Clear</Button>}
        </div>
        {!events?.length ? <p className="text-[13px] leading-5 text-ink-muted">No warnings yet. When Browser Guard stops or warns about a website, it shows here.</p> : (
          <ul className="divide-y divide-line">
            {events.slice(0, 20).map((e) => (
              <li key={e.at} className="space-y-1 py-2.5">
                <div className="flex items-start justify-between gap-2"><span className="min-w-0 break-all text-sm text-ink">{e.host}</span><Badge tone={KIND[e.kind].tone}>{KIND[e.kind].label}</Badge></div>
                <p className="text-xs leading-5 text-ink-muted">{e.reason}</p>
                <p className="text-xs text-ink-faint">{time(e.at)}</p>
              </li>
            ))}
          </ul>
        )}
        <Button size="sm" iconRight={ArrowUpRight} onClick={() => openTab(chrome.runtime.getURL('dashboard.html'))}>Open dashboard</Button>
        <p className="text-xs text-ink-faint">This list stays in this browser.</p>
      </Card>
      <Card padded={false} className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-ink">Your checks</h2>
          <Button size="sm" variant="ghost" iconRight={ArrowUpRight} onClick={() => openTab(page('history'))}>Open full history</Button>
        </div>
        {error ? <Notice tone="elevated">{error}</Notice> : !items ? <Loading text="Loading your checks…" /> : items.length === 0 ? <p className="text-[13px] text-ink-muted">No checks yet.</p> : (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0"><p className="truncate text-sm text-ink" title={i.title}>{i.title}</p><p className="text-xs text-ink-faint">{`${TYPE[i.type] ?? 'Check'} · ${time(i.atIso)}`}</p></div>
                {i.status === 'UNVERIFIED' || i.status === 'ANALYSIS FAILED' ? <Badge>Could not tell</Badge> : <RiskScorePill score={i.score} classification={i.classification} compact />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
