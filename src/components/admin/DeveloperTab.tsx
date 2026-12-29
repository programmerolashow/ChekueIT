/** Administration → Developer queue: complaints support escalated to the Super admin. */
import { useEffect, useState } from 'react';
import { developerQueueApi, staffComplaintsApi } from '../../lib/complaintsApi';
import { COMPLAINT_CATEGORIES, COMPLAINT_FEATURES, DEV_PROGRESS, DEV_STATUS, type DevTicket } from '../../shared/complaints';
import { FileList } from '../support/FilePicker';
import { AlertCircle, ArrowLeft, Terminal } from '../ui/icons';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Notice, SegmentedControl, Select, Textarea } from '../ui/primitives';
import { Entry, escalationFacts, Facts, History, labelOf, problemOf, roleName, SeverityBadge, TextSheet } from './ComplaintsTab';
import { LoadState, Pager, useLoad, when } from './shared';

export function DeveloperTab({ selected, onSelect, onOpenComplaint }: { selected: string | null; onSelect: (id: string | null) => void; onOpenComplaint: (id: string) => void }) {
  const [queue, setQueue] = useState<'open' | 'returned'>('open');
  const [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useLoad(() => (selected ? Promise.resolve(null) : developerQueueApi.list({ queue, limit: 25, offset })), [queue, offset, selected]);
  if (selected) return <Ticket key={selected} id={selected} onBack={() => onSelect(null)} onOpenComplaint={onOpenComplaint} />;
  return (
    <div className="space-y-4">
      <SegmentedControl label="Queue" value={queue} onChange={(q) => { setOffset(0); setQueue(q); }} options={[{ value: 'open', label: data ? `With you (${data.counts.open})` : 'With you' }, { value: 'returned', label: data ? `Returned (${data.counts.returned})` : 'Returned' }]} />
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : data.tickets.length === 0 ? (
        <Card><EmptyState icon={Terminal} title={queue === 'open' ? 'Nothing to investigate' : 'Nothing returned yet'} description="Complaints that support escalates to you appear here." /></Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {data.tickets.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => onSelect(x.id)} className="w-full text-start py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 rounded-2xl hover:bg-sunken sm:px-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink wrap-anywhere">{x.summary}</span>
                    <span className="block text-xs text-ink-faint"><span className="font-mono">{x.reference}</span> · {labelOf(COMPLAINT_FEATURES, x.feature)} · {when(x.createdAtIso)}{x.assignee ? ` · ${x.assignee}` : ''}</span>
                  </span>
                  <span className="flex flex-wrap gap-1.5"><SeverityBadge value={x.severity} /><Badge tone={DEV_STATUS[x.status].tone}>{DEV_STATUS[x.status].label}</Badge></span>
                </button>
              </li>
            ))}
          </ul>
          <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />
        </Card>
      )}
    </div>
  );
}

function Ticket({ id, onBack, onOpenComplaint }: { id: string; onBack: () => void; onOpenComplaint: (id: string) => void }) {
  const { data, error, loading, reload } = useLoad(() => developerQueueApi.get(id), [id]);
  const [fresh, setFresh] = useState<DevTicket | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [ask, setAsk] = useState(false);
  const [returning, setReturning] = useState(false);
  const [f, setF] = useState<{ status: string; fixSummary: string; deployment: string } | null>(null);
  useEffect(() => setFresh(null), [data]);
  const x = fresh ?? data?.ticket ?? null;

  const act = async (run: () => Promise<{ ticket: DevTicket }>, done?: () => void) => {
    setBusy(true);
    setProblem(null);
    try {
      setFresh((await run()).ticket);
      done?.();
    } catch (e) {
      setProblem(problemOf(e));
      if ((e as { code?: string }).code === 'changed') reload();
    }
    setBusy(false);
  };
  const back = <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack}>Developer queue</Button>;
  if (!x) return <div className="space-y-4">{back}<LoadState loading={loading} error={error} onRetry={reload} /></div>;

  const open = x.status !== 'returned';
  const form = f ?? { status: x.status === 'received' ? 'investigating' : x.status, fixSummary: x.fixSummary ?? '', deployment: x.deployment ?? '' };
  const fixed = form.status === 'fix_implemented' || form.status === 'ready_for_testing';
  return (
    <div className="space-y-4">
      {back}
      <Card>
        <div className="flex flex-col lg:flex-row lg:items-start gap-4 justify-between">
          <div className="min-w-0">
            <p className="text-xs font-mono text-ink-faint">{x.reference}</p>
            <h2 className="text-lg font-semibold text-ink wrap-anywhere mt-0.5">{x.summary}</h2>
            <div className="flex flex-wrap gap-1.5 mt-2.5"><Badge tone={DEV_STATUS[x.status].tone}>{DEV_STATUS[x.status].label}</Badge><SeverityBadge value={x.severity} /><Badge>{labelOf(COMPLAINT_CATEGORIES, x.category)}</Badge></div>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {open && !x.assignee && <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => developerQueueApi.accept(id))}>Accept</Button>}
            {open && <Button size="sm" disabled={busy} onClick={() => setReturning(true)}>Return to support</Button>}
            <Button size="sm" variant="ghost" onClick={() => onOpenComplaint(x.complaintId)}>Open the complaint</Button>
          </div>
        </div>
        {x.status === 'fix_implemented' || x.status === 'ready_for_testing' ? <Notice tone="low" className="mt-4">Return it to support so they can test the fix and tell the customer.</Notice> : null}
        {problem && !returning && <Notice tone="critical" icon={AlertCircle} className="mt-4">{problem}</Notice>}
      </Card>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] items-start">
        <div className="space-y-4 min-w-0">
          <Card><CardHeader title="Investigation details" description={`Escalated by ${x.escalatedBy ?? 'a removed account'}, ${when(x.createdAtIso)}`} /><div className="mt-4"><Facts rows={escalationFacts(x)} /></div></Card>
          {x.earlier.length > 0 && <Card><CardHeader title="Earlier escalations of this complaint" /><ul className="mt-2 divide-y divide-line">{x.earlier.map((e) => <li key={e.id} className="py-2 text-[13px]"><p className="text-ink wrap-anywhere">{e.summary}</p><p className="text-ink-muted wrap-anywhere">{e.fixSummary ?? 'No fix recorded'}</p><p className="text-xs text-ink-faint">{when(e.createdAtIso)}</p></li>)}</ul></Card>}
          <Card>
            <CardHeader title="Discussion with support" description="Internal. The customer never sees it." />
            {x.notes.length > 0 && <ol className="space-y-3 mt-4">{x.notes.map((n) => <Entry key={n.id} tone="internal" who={`${n.author}, ${roleName(n.role)}`} at={n.createdAtIso}>{n.body}</Entry>)}</ol>}
            {open && (
              <div className="mt-4 space-y-3">
                <Textarea aria-label="Technical note" rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
                <label className="flex items-center gap-2.5 text-sm text-ink cursor-pointer"><input type="checkbox" className="accent-brand" checked={ask} onChange={(e) => setAsk(e.target.checked)} />I need more information from support</label>
                <Button size="sm" variant="primary" disabled={busy || note.trim().length < 2} onClick={() => act(() => developerQueueApi.note(id, note.trim(), ask), () => { setNote(''); setAsk(false); })}>{ask ? 'Ask support' : 'Save note'}</Button>
              </div>
            )}
          </Card>
        </div>
        <div className="space-y-4 min-w-0">
          {open && (
            <Card className="space-y-4">
              <CardHeader title="Progress" />
              <Field label="Development status" htmlFor="dt-status">
                <Select id="dt-status" value={form.status} onChange={(e) => setF({ ...form, status: e.target.value })}>{DEV_PROGRESS.map((s) => <option key={s} value={s}>{DEV_STATUS[s].label}</option>)}</Select>
              </Field>
              {fixed && (
                <>
                  <Field label="What was changed" htmlFor="dt-fix"><Textarea id="dt-fix" rows={3} maxLength={4000} value={form.fixSummary} onChange={(e) => setF({ ...form, fixSummary: e.target.value })} /></Field>
                  <Field label="Deployment and how to test" optional htmlFor="dt-dep"><Textarea id="dt-dep" rows={3} maxLength={2000} value={form.deployment} onChange={(e) => setF({ ...form, deployment: e.target.value })} /></Field>
                </>
              )}
              <Button variant="primary" size="sm" loading={busy && !returning} disabled={fixed && form.fixSummary.trim().length < 5} onClick={() => act(() => developerQueueApi.progress(id, fixed ? form : { status: form.status }), () => setF(null))}>Update progress</Button>
            </Card>
          )}
          {x.files.length > 0 && <Card><CardHeader title="Files" /><div className="mt-1"><FileList files={x.files} onOpen={(file) => void staffComplaintsApi.open(x.complaintId, file).catch((e) => setProblem(problemOf(e)))} /></div></Card>}
          <History events={x.events} />
        </div>
      </div>
      {returning && <TextSheet title="Return to support" label={x.fixSummary ? 'How should support test it?' : 'What did you find?'} confirm="Return to support" check={null} busy={busy} problem={problem} onClose={() => { setReturning(false); setProblem(null); }} onSend={(text) => act(() => developerQueueApi.giveBack(id, text), () => setReturning(false))} />}
    </div>
  );
}
