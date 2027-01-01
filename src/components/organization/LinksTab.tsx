/** Saved link batches. Checks run in this browser through the normal metered route, and an interrupted batch can be continued. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { UsageLimitError } from '../../lib/analysisApi';
import { downloadBlob, orgApi, orgError, type LinkBatchItem, type Org } from '../../lib/orgApi';
import { toCsv } from '../../shared/csv';
import { countLinks, type LinkCounts } from '../../shared/linkBatch';
import type { UnifiedVerificationRecord } from '../../types/security';
import { RiskScorePill, VerificationStatusBadge } from '../StatusBadge';
import { AlertCircle, ArrowLeft, Download, Layers, Plus } from '../ui/icons';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Sheet, Textarea } from '../ui/primitives';
import { LoadGate, dayTime, useLoad } from './shared';

export type CheckLink = (url: string) => Promise<UnifiedVerificationRecord>;

export function LinksTab({ org, batchId, onOpen, onCheckLink }: { org: Org; batchId?: string; onOpen: (id?: string) => void; onCheckLink: CheckLink }) {
  return batchId ? <Batch key={batchId} org={org} id={batchId} onBack={() => onOpen()} onCheckLink={onCheckLink} /> : <BatchList org={org} onOpen={onOpen} />;
}

function Counts({ counts: c }: { counts: LinkCounts }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {c.dangerous > 0 && <Badge tone="critical">{c.dangerous} high risk</Badge>}
      {c.suspicious > 0 && <Badge tone="elevated">{c.suspicious} suspicious</Badge>}
      {c.safe > 0 && <Badge tone="low">{c.safe} with safe indicators</Badge>}
      {c.noAnswer > 0 && <Badge>{c.noAnswer} without an answer</Badge>}
      {c.failed > 0 && <Badge tone="elevated">{c.failed} failed</Badge>}
      {c.waiting > 0 && <Badge tone="moderate">{c.waiting} not checked</Badge>}
    </span>
  );
}

function BatchList({ org, onOpen }: { org: Org; onOpen: (id: string) => void }) {
  const { data, error, reload } = useLoad(() => orgApi.batches(org.id), [org.id]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!data) return <LoadGate error={error} onRetry={reload} />;
  const urls = [...new Set(text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
  const canRun = data.role === 'owner' || data.role === 'analyst';

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const { id } = await orgApi.createBatch(org.id, { name: name.trim(), urls });
      onOpen(id);
    } catch (err) {
      setProblem(orgError(err));
      setBusy(false);
    }
  };

  const start = canRun && <Button variant="primary" size="sm" icon={Plus} onClick={() => setCreating(true)}>New batch</Button>;
  return (
    <Card>
      <CardHeader title="Link batches" description={`Check up to ${data.limit} links at once. Your team can see the results.`} action={start} />
      {data.batches.length === 0 ? (
        <EmptyState icon={Layers} title="No batches yet" description="Paste a list of links to check them together." />
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {data.batches.map((b) => (
              <li key={b.id}>
                <button type="button" onClick={() => onOpen(b.id)} className="w-full py-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-start hover:bg-sunken">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block text-sm font-medium text-ink wrap-anywhere">{b.name}</span>
                    <span className="block text-xs text-ink-muted wrap-anywhere">{b.createdBy ?? 'Former member'} · {dayTime(b.createdAtIso)}</span>
                  </span>
                  <Counts counts={b.counts} />
                </button>
              </li>
          ))}
        </ul>
      )}
      <Sheet open={creating} onClose={() => setCreating(false)} title="New link batch" description="Each link uses one of your monthly checks.">
        <form onSubmit={create} className="space-y-4">
          <Field label="Name" optional htmlFor="lb-name"><Input id="lb-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Supplier websites, December" /></Field>
          <Field label="Links" htmlFor="lb-urls" hint={`${urls.length} of ${data.limit}. One per line.`} error={urls.length > data.limit ? `Remove ${urls.length - data.limit} to continue.` : undefined}>
            <Textarea id="lb-urls" rows={8} className="font-mono text-xs" required value={text} onChange={(e) => setText(e.target.value)} placeholder={'https://example.com\nhttps://example.org/login'} />
          </Field>
          {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
          <Button type="submit" variant="primary" block loading={busy} disabled={!urls.length || urls.length > data.limit}>Check {urls.length || ''} link{urls.length === 1 ? '' : 's'}</Button>
        </form>
      </Sheet>
    </Card>
  );
}

function Batch({ org, id, onBack, onCheckLink }: { org: Org; id: string; onBack: () => void; onCheckLink: CheckLink }) {
  const { data, error, reload } = useLoad(() => orgApi.batch(org.id, id), [org.id, id]);
  const [items, setItems] = useState<LinkBatchItem[] | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  const started = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (data) setItems(data.items);
  }, [data]);

  const run = async (list: LinkBatchItem[]) => {
    setProblem(null);
    for (const item of list) {
      if (!alive.current) return;
      setCurrent(item.position);
      let next: LinkBatchItem;
      try {
        const r = await onCheckLink(item.url);
        await orgApi.finishItem(org.id, id, item.position, { verificationId: r.id });
        next = { ...item, status: 'done', verificationStatus: r.verificationStatus, riskScore: r.riskScore, riskClassification: r.riskClassification, error: null };
      } catch (e) {
        if (e instanceof UsageLimitError) {
          // The rest would fail the same way; they stay unchecked and can be continued later.
          setProblem(`${e.message} The remaining links are saved; continue this batch later.`);
          break;
        }
        const message = orgError(e);
        await orgApi.finishItem(org.id, id, item.position, { error: message }).catch(() => undefined);
        next = { ...item, status: 'failed', error: message };
      }
      if (!alive.current) return;
      setItems((all) => all?.map((x) => (x.position === next.position ? next : x)) ?? null);
    }
    if (alive.current) setCurrent(null);
  };

  // A batch that was just created starts by itself; one that was interrupted waits for Continue.
  useEffect(() => {
    if (!data || started.current || !data.batch.mine) return;
    const fresh = data.items.every((i) => i.status === 'queued') && Date.now() - Date.parse(data.batch.createdAtIso) < 60_000;
    if (!fresh) return;
    started.current = true;
    void run(data.items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  if (!data || !items) return <LoadGate error={error} onRetry={reload} />;
  const todo = items.filter((i) => i.status !== 'done');
  const running = current !== null;

  const exportCsv = () =>
    downloadBlob(
      new Blob([toCsv([['link', 'result', 'risk_score', 'risk', 'error'], ...items.map((i) => [i.url, i.status === 'done' ? i.verificationStatus : i.status === 'failed' ? 'FAILED' : 'NOT CHECKED', i.riskScore, i.riskClassification, i.error])])], { type: 'text/csv;charset=utf-8' }),
      `${data.batch.name.replace(/[^\w-]+/g, '-').slice(0, 60) || 'links'}.csv`
    );

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>All batches</Button>
      {problem && <Notice tone="elevated" icon={AlertCircle}>{problem}</Notice>}
      <Card>
        <CardHeader
          title={data.batch.name}
          description={`${data.batch.createdBy ?? 'Former member'} · ${dayTime(data.batch.createdAtIso)}`}
          action={<Button size="sm" icon={Download} onClick={exportCsv}>Export</Button>}
        />
        <div className="mt-4" role="status">
          <div className="h-1.5 rounded-full bg-sunken overflow-hidden"><div className="h-full bg-brand rounded-full transition-[width]" style={{ width: `${((items.length - todo.length) / items.length) * 100}%` }} /></div>
          <p className="text-xs text-ink-muted mt-2">{items.length - todo.length} of {items.length} checked{running ? '. Keep this page open until it finishes.' : ''}</p>
        </div>
        <div className="mt-3"><Counts counts={countLinks(items)} /></div>
        {!running && todo.length > 0 && data.batch.mine && (
          <Button className="mt-3" variant="primary" size="sm" onClick={() => void run(todo)}>
            {todo.some((i) => i.status === 'queued') ? 'Continue' : 'Retry failed'} ({todo.length})
          </Button>
        )}
        <ul className="mt-3 divide-y divide-line">
          {items.map((i) => (
            <li key={i.position} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="min-w-0 flex-1 basis-56">
                <span className="block text-[13px] font-mono text-ink wrap-anywhere">{i.url}</span>
                {i.error && <span className="block text-xs text-risk-critical-ink mt-0.5">{i.error}</span>}
              </span>
              {i.status === 'done' && i.verificationStatus && i.riskClassification && i.riskScore !== null ? (
                <>
                  <VerificationStatusBadge status={i.verificationStatus} />
                  <RiskScorePill score={i.riskScore} classification={i.riskClassification} compact />
                </>
              ) : (
                <Badge tone={i.position === current ? 'brand' : i.status === 'failed' ? 'elevated' : 'neutral'}>{i.position === current ? 'Checking…' : i.status === 'failed' ? 'Failed' : 'Not checked'}</Badge>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
