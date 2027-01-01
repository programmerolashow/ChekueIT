/** Administration → Status page: post, update and close what the public reads at /status. */
import { useState } from 'react';
import { adminApi } from '../../lib/adminApi';
import { AlertCircle } from '../ui/icons';
import { Badge, Button, Card, CardHeader, Field, Input, Notice, Select, Sheet, Textarea } from '../ui/primitives';
import { LoadState, useLoad, when } from './shared';

type Kind = 'incident' | 'maintenance' | 'announcement';
interface Incident { id: string; kind: Kind; title: string; message: string; impact: string; status: 'open' | 'resolved'; startsAtIso: string; resolvedAtIso: string | null; createdBy: string | null }

const KIND: Record<Kind, string> = { incident: 'Incident', maintenance: 'Maintenance', announcement: 'Announcement' };
const IMPACT: Record<string, string> = { minor: 'Minor: slow, or some people affected', major: 'Major: something does not work', critical: 'Critical: ChekueIT is down' };
const NEW = { kind: 'incident' as Kind, title: '', message: '', impact: 'minor', startsAt: '' };

function Words({ f, set }: { f: { title: string; message: string; impact: string; kind: Kind }; set: (v: { title?: string; message?: string; impact?: string }) => void }) {
  return (
    <>
      {f.kind === 'incident' && (
        <Field label="How serious is it?" htmlFor="st-impact">
          <Select id="st-impact" value={f.impact} onChange={(e) => set({ impact: e.target.value })}>{Object.entries(IMPACT).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</Select>
        </Field>
      )}
      <Field label="Title" htmlFor="st-title"><Input id="st-title" maxLength={140} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
      <Field label="Message" htmlFor="st-message" hint="Say what is affected, what people can do meanwhile, and when you will write again. Shown in the language you write it in.">
        <Textarea id="st-message" rows={4} maxLength={2000} value={f.message} onChange={(e) => set({ message: e.target.value })} />
      </Field>
    </>
  );
}
const ready = (f: { title: string; message: string }) => f.title.trim().length >= 3 && f.message.trim().length >= 10;
const problemOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

export function StatusTab() {
  const { data, error, loading, reload } = useLoad(() => adminApi<{ incidents: Incident[] }>('/status'), []);
  const [f, setF] = useState(NEW);
  const [edit, setEdit] = useState<Incident | null>(null);
  const [words, setWords] = useState({ title: '', message: '', impact: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (work: () => Promise<unknown>, done: () => void) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      done();
      reload();
    } catch (e) {
      setProblem(problemOf(e));
    }
    setBusy(false);
  };
  const post = () => run(() => adminApi('/status', { method: 'POST', body: { ...f, startsAtIso: f.startsAt ? new Date(f.startsAt).toISOString() : undefined } }), () => setF(NEW));
  const save = (close: boolean) => run(() => adminApi(`/status/${edit!.id}`, { method: 'PATCH', body: { ...words, seenMessage: edit!.message, close } }), () => setEdit(null));
  const open = (i: Incident) => {
    setProblem(null);
    setWords({ title: i.title, message: i.message, impact: i.impact });
    setEdit(i);
  };
  const isOpen = data?.incidents.filter((i) => i.status === 'open') ?? [];
  const closed = data?.incidents.filter((i) => i.status === 'resolved') ?? [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="New post" description="Everyone can read it on the status page within a minute." action={<a className="text-[13px] text-brand hover:underline" href="/status" target="_blank" rel="noreferrer">Open the status page</a>} />
        <div className="mt-4 space-y-4">
          <Field label="What is this about?" htmlFor="st-kind">
            <Select id="st-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Kind })}>{(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</Select>
          </Field>
          {f.kind === 'maintenance' && <Field label="Starts" optional htmlFor="st-start" hint="Leave empty if it starts now."><Input id="st-start" type="datetime-local" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>}
          <Words f={f} set={(v) => setF({ ...f, ...v })} />
          {problem && !edit && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
          <Button variant="primary" loading={busy && !edit} disabled={!ready(f)} onClick={() => void post()}>Publish</Button>
        </div>
      </Card>
      {!data ? <LoadState loading={loading} error={error} onRetry={reload} /> : (
        <>
          <List title="Open now" none="Nothing is open." items={isOpen} onOpen={open} />
          <List title="Closed" none="Nothing has been posted yet." items={closed} />
        </>
      )}
      <Sheet open={!!edit} onClose={() => setEdit(null)} title="Update this post" description="The new words replace the old ones on the status page.">
        {edit && (
          <div className="space-y-4">
            <Words f={{ ...words, kind: edit.kind }} set={(v) => setWords({ ...words, ...v })} />
            {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" loading={busy} disabled={!ready(words)} onClick={() => void save(false)}>Save</Button>
              <Button disabled={busy || !ready(words)} onClick={() => void save(true)}>Save and close</Button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

function List({ title, none, items, onOpen }: { title: string; none: string; items: Incident[]; onOpen?: (i: Incident) => void }) {
  return (
    <Card>
      <CardHeader title={title} />
      {items.length === 0 ? <p className="text-[13px] text-ink-muted mt-3">{none}</p> : (
        <ul className="mt-2 divide-y divide-line">
          {items.map((i) => (
            <li key={i.id} className="py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><Badge tone={i.kind === 'incident' ? 'critical' : 'neutral'}>{KIND[i.kind]}</Badge><p className="text-sm font-medium text-ink wrap-anywhere">{i.title}</p></div>
                <p className="text-[13px] text-ink-muted wrap-anywhere whitespace-pre-line mt-1">{i.message}</p>
                <p className="text-xs text-ink-faint mt-1 wrap-anywhere">{when(i.startsAtIso)}{i.resolvedAtIso ? ` – ${when(i.resolvedAtIso)}` : ''} · {i.createdBy ?? 'unknown'}</p>
              </div>
              {onOpen && <Button size="sm" onClick={() => onOpen(i)}>Update</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
