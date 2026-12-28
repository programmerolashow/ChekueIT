import { dateLocale, inZone, numberLocale } from '../../i18n';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { orgError, type OrgActivity, type OrgRole, type OrgStatus } from '../../lib/orgApi';
import { humanizeCode } from '../../lib/labels';
import { AlertCircle, RefreshCw } from '../ui/icons';
import { Badge, Button, Notice, Skeleton, type Tone } from '../ui/primitives';

/** Loads on mount and whenever deps change; stale answers are dropped. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, error: null, loading: true }));
    load()
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((e: unknown) => live && setState((s) => ({ ...s, error: orgError(e), loading: false })));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { ...state, reload: useCallback(() => setNonce((n) => n + 1), []) };
}

export function LoadGate({ error, onRetry, rows = 3 }: { error: string | null; onRetry: () => void; rows?: number }) {
  if (error)
    return (
      <Notice tone="critical" icon={AlertCircle} action={<Button size="sm" icon={RefreshCw} onClick={onRetry}>Try again</Button>}>
        {error}
      </Notice>
    );
  return <div className="space-y-3" aria-busy="true">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}</div>;
}

export const day = (isoDate: string) => new Date(isoDate).toLocaleDateString(dateLocale('en-NG'), inZone({ day: 'numeric', month: 'short', year: 'numeric' }));
export const dayTime = (isoDate: string) => new Date(isoDate).toLocaleString(dateLocale('en-NG'), inZone({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }));

export const ROLE_TEXT: Record<OrgRole, string> = { owner: 'Owner', analyst: 'Analyst', viewer: 'Viewer', admin: 'Platform admin' };

export const STATUS_TEXT: Record<OrgStatus, { label: string; text: string; tone: Tone }> = {
  pending: { label: 'Waiting for review', text: 'ChekueIT will review your organisation. You can prepare everything else in the meantime.', tone: 'moderate' },
  under_review: { label: 'Under review', text: 'A ChekueIT reviewer is checking your organisation now.', tone: 'moderate' },
  info_requested: { label: 'More information needed', text: 'The reviewer has a question for you.', tone: 'elevated' },
  verified: { label: 'Verified', text: 'Documents you register are confirmed when someone checks them.', tone: 'low' },
  rejected: { label: 'Not verified', text: 'Your documents cannot be confirmed yet. You can reply to the reviewer.', tone: 'critical' },
  suspended: { label: 'Suspended', text: 'Your documents are not being confirmed at the moment.', tone: 'high' },
  revoked: { label: 'Approval removed', text: 'ChekueIT removed this organisation’s approval. Its documents are no longer confirmed.', tone: 'critical' },
};

export function StatusBadge({ status }: { status: OrgStatus }) {
  return <Badge tone={STATUS_TEXT[status].tone}>{STATUS_TEXT[status].label}</Badge>;
}

export function ActivityList({ items }: { items: OrgActivity[] }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((a) => (
        <li key={a.id} className="py-3 text-[13px]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-medium text-ink">{humanizeCode(a.action)}</span>
            <time dateTime={a.createdAtIso} className="text-xs text-ink-faint">{dayTime(a.createdAtIso)}</time>
          </div>
          <p className="text-ink-muted mt-0.5 wrap-anywhere">{a.details}</p>
          <p className="text-xs text-ink-faint mt-0.5 wrap-anywhere">{a.actorEmail}</p>
        </li>
      ))}
    </ul>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  if (total <= pageSize) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3 text-[13px] text-ink-muted">
      <span>{page * pageSize + 1}–{Math.min(total, (page + 1) * pageSize)} of {total.toLocaleString(numberLocale())}</span>
      <span className="flex gap-2">
        <Button size="sm" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" disabled={(page + 1) * pageSize >= total} onClick={() => onPage(page + 1)}>Next</Button>
      </span>
    </nav>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="text-sm text-ink mt-0.5 wrap-anywhere">{children}</dd>
    </div>
  );
}
