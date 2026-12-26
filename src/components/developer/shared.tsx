import { useEffect, useState } from 'react';
import { copyText } from '../../lib/clipboard';
import type { DevVerification } from '../../lib/developerApi';
import { humanizeCode } from '../../lib/labels';
import { ArrowLeft, Check, Copy } from '../ui/icons';
import { Badge, Button, type Tone } from '../ui/primitives';

export const TYPE_LABEL: Record<DevVerification['type'], string> = { url: 'Link', qr: 'QR code', document: 'Document', issuer_document: 'Issuer document' };
const VERDICT_TONE: Record<string, Tone> = { verified: 'low', safe_indicators: 'moderate', suspicious: 'elevated', high_risk: 'critical' };

export function ResultBadge({ v }: { v: DevVerification }) {
  if (v.status === 'failed') return <Badge tone="critical">Failed</Badge>;
  if (v.status !== 'completed') return <Badge tone="brand">{v.status === 'queued' ? 'Queued' : 'In progress'}</Badge>;
  return <Badge tone={VERDICT_TONE[v.verdict ?? ''] ?? 'neutral'}>{v.verdict ? humanizeCode(v.verdict) : 'Completed'}</Badge>;
}

export function StatusBadge({ code }: { code: number }) {
  return <Badge tone={code < 400 ? 'low' : code < 500 ? 'elevated' : 'critical'}>{code}</Badge>;
}

/** What was checked, from the stored summary: a link, a file name or a reference. */
export function subjectOf(input: Record<string, unknown>): string {
  for (const k of ['url', 'file_name', 'reference_number', 'content', 'payload']) if (typeof input[k] === 'string' && input[k]) return input[k] as string;
  return Object.values(input).find((x): x is string => typeof x === 'string' && x !== '') ?? '';
}

export function CopyId({ id }: { id: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${id}`}
      className="inline-flex items-center gap-1.5 font-mono text-xs text-ink hover:text-brand text-start break-all"
      onClick={async () => {
        if (!(await copyText(id))) return;
        setDone(true);
        window.setTimeout(() => setDone(false), 1800);
      }}
    >
      {id}
      {done ? <Check weight="bold" className="size-3.5 shrink-0" /> : <Copy className="size-3.5 shrink-0" />}
    </button>
  );
}

export function Json({ value }: { value: unknown }) {
  return <pre tabIndex={0} className="mt-3 rounded-2xl bg-sunken p-4 text-xs font-mono text-ink overflow-auto max-h-[28rem]">{JSON.stringify(value, null, 2)}</pre>;
}

export function Back({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onClick}>{label}</Button>;
}

export function MorePager({ page, hasMore, onPage }: { page: number; hasMore: boolean; onPage: (p: number) => void }) {
  if (!page && !hasMore) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between text-[13px] text-ink-muted">
      <span>Page {page + 1}</span>
      <span className="flex gap-2">
        <Button size="sm" disabled={!page} onClick={() => onPage(page - 1)}>Newer</Button>
        <Button size="sm" disabled={!hasMore} onClick={() => onPage(page + 1)}>Older</Button>
      </span>
    </nav>
  );
}

/** The typed text, once typing pauses. */
export function useSettled(text: string): string {
  const [value, setValue] = useState(text.trim());
  useEffect(() => {
    const t = window.setTimeout(() => setValue(text.trim()), 350);
    return () => window.clearTimeout(t);
  }, [text]);
  return value;
}
