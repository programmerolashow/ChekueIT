/** Administration → Complaints: the queue, and one complaint with its conversation, notes and history. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { staffComplaintsApi, type ComplaintCounts } from '../../lib/complaintsApi';
import { COMPLAINT_CATEGORIES, COMPLAINT_FEATURES, COMPLAINT_STATUS, DEV_STATUS, DONE_STATUSES, PRIORITIES, SEVERITIES, type Escalation, type StaffComplaint, type StaffEvent } from '../../shared/complaints';
import { FileList, FilePicker } from '../support/FilePicker';
import { AlertCircle, ArrowLeft, Lock, MessageSquarePlus, Search, Send, Terminal } from '../ui/icons';
import { Badge, Button, Card, CardHeader, cx, EmptyState, Field, Input, Notice, SegmentedControl, Select, Sheet, Textarea } from '../ui/primitives';
import { LoadState, Pager, useLoad, when } from './shared';

export const problemOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
export const labelOf = (list: Array<{ value: string; label: string }>, v: unknown) => list.find((o) => o.value === v)?.label ?? String(v ?? '—');
const toneOf = <T extends { value: string; tone: 'neutral' | 'brand' | 'moderate' | 'elevated' | 'high' | 'low' | 'critical' }>(list: T[], v: string) => list.find((o) => o.value === v)?.tone ?? 'neutral';
export const SeverityBadge = ({ value }: { value: string }) => <Badge tone={toneOf(SEVERITIES, value)}>{labelOf(SEVERITIES, value)} severity</Badge>;
const PriorityBadge = ({ value }: { value: string }) => <Badge tone={toneOf(PRIORITIES, value)}>{labelOf(PRIORITIES, value)} priority</Badge>;

const QUEUES: Array<{ value: string; label: string; count: keyof ComplaintCounts | null }> = [
  { value: 'open', label: 'Open', count: 'open' },
  { value: 'new', label: 'New', count: 'new' },
  { value: 'awaiting_user', label: 'Waiting for customer', count: 'awaiting_user' },
  { value: 'escalated', label: 'Escalated', count: 'escalated' },
  { value: 'testing', label: 'To test', count: 'testing' },
  { value: 'resolved', label: 'Resolved', count: 'resolved' },
  { value: 'all', label: 'All', count: null },
];

/** "45 min", "3 h", "2 days". */
const span = (min: number | null) => (min === null ? '—' : min < 60 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`);

function ResponseTimes() {
  const [days, setDays] = useState('30');
  const { data } = useLoad(() => staffComplaintsApi.responseTimes(days), [days]);
  return (
    <Card>
      <CardHeader
        title="Response times"
        description="For complaints sent in this period. Half were answered faster than the time shown."
        action={<Select aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)}><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></Select>}
      />
      {data && (
        <dl className="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-3 text-[13px]">
          <div><dt className="text-ink-muted">First answer</dt><dd className="mt-0.5 font-medium text-ink tabular-nums">{span(data.firstReplyMinutes)}</dd></div>
          <div><dt className="text-ink-muted">Solved</dt><dd className="mt-0.5 font-medium text-ink tabular-nums">{span(data.resolutionMinutes)}</dd></div>
          <div><dt className="text-ink-muted">Answered within 24 hours</dt><dd className="mt-0.5 font-medium text-ink tabular-nums">{data.answeredWithinDay} / {data.received}</dd></div>
          <div><dt className="text-ink-muted">Not answered yet</dt><dd className="mt-0.5 font-medium text-ink tabular-nums">{data.unanswered}{data.oldestUnansweredMinutes !== null && <span className="block text-xs font-normal text-ink-muted">{`oldest ${span(data.oldestUnansweredMinutes)}`}</span>}</dd></div>
        </dl>
      )}
    </Card>
  );
}

export function ComplaintsTab({ can, currentUid, selected, onSelect }: { can: (p: string) => boolean; currentUid: string; selected: string | null; onSelect: (id: string | null) => void }) {
  const [typed, setTyped] = useState('');
  const [f, setF] = useState({ q: '', queue: 'open', category: '', priority: '', assignee: '' });
  const [offset, setOffset] = useState(0);
  const change = (patch: Partial<typeof f>) => {
    setOffset(0);
    setF((x) => ({ ...x, ...patch }));
  };
  useEffect(() => {
    const timer = setTimeout(() => typed.trim() !== f.q && change({ q: typed.trim() }), 300);
    return () => clearTimeout(timer);
  }, [typed, f.q]);
  // Coming back from one complaint shows its new state.
  const { data, error, loading, reload } = useLoad(() => (selected ? Promise.resolve(null) : staffComplaintsApi.list({ ...f, limit: 25, offset })), [f, offset, selected]);
  if (selected) return <ComplaintDetail key={selected} id={selected} can={can} currentUid={currentUid} onBack={() => onSelect(null)} onOpen={onSelect} />;
  const counts = data?.counts;
  return (
    <div className="space-y-4">
      {counts && (
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {([['Open', counts.open], ['Waiting for support', counts.needsReply], ['Urgent', counts.urgent], ['Escalated', counts.escalated]] as const).map(([k, v]) => (
            <Card key={k} className="min-w-0"><dt className="text-[13px] text-ink-muted">{k}</dt><dd className="text-2xl font-semibold text-ink mt-1 tabular-nums">{v}</dd></Card>
          ))}
        </dl>
      )}
      <ResponseTimes />
      <SegmentedControl label="Queue" value={f.queue} onChange={(queue) => change({ queue })} options={QUEUES.map((q) => ({ value: q.value, label: counts && q.count ? `${q.label} (${counts[q.count]})` : q.label }))} />
      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Search" htmlFor="cq-q"><Input id="cq-q" leadingIcon={Search} placeholder="Reference, subject, name, tag" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
          <Field label="Category" htmlFor="cq-cat"><Select id="cq-cat" value={f.category} onChange={(e) => change({ category: e.target.value })}><option value="">All</option>{COMPLAINT_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
          <Field label="Priority" htmlFor="cq-pri"><Select id="cq-pri" value={f.priority} onChange={(e) => change({ priority: e.target.value })}><option value="">All</option>{PRIORITIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
          <Field label="Assigned to" htmlFor="cq-who"><Select id="cq-who" value={f.assignee} onChange={(e) => change({ assignee: e.target.value })}><option value="">Anyone</option><option value="me">Me</option><option value="none">Nobody</option></Select></Field>
        </div>
      </Card>
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : data.complaints.length === 0 ? (
        <Card><EmptyState icon={MessageSquarePlus} title="No complaints here" description="Complaints people send from their Support page appear in this list." /></Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {data.complaints.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onSelect(c.id)} className="w-full text-start py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 rounded-2xl hover:bg-sunken sm:px-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      {c.needsReply && <span className="size-2 rounded-full bg-brand shrink-0" role="img" aria-label="Waiting for support" />}
                      <span className="text-sm font-medium text-ink truncate">{c.subject}</span>
                    </span>
                    <span className="block text-[13px] text-ink-muted wrap-anywhere">{c.customerName} · {labelOf(COMPLAINT_CATEGORIES, c.category)}</span>
                    <span className="block text-xs text-ink-faint"><span className="font-mono">{c.reference}</span> · {when(c.updatedAtIso)} · {c.assignee ? `Assigned to ${c.assignee}` : 'Nobody assigned'}</span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {(c.priority === 'high' || c.priority === 'urgent') && <PriorityBadge value={c.priority} />}
                    <Badge tone={COMPLAINT_STATUS[c.status].tone}>{COMPLAINT_STATUS[c.status].label}</Badge>
                  </span>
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

/* ----------------------------------------------------------- One complaint */

const EVENT: Record<string, (d: Record<string, unknown>) => string> = {
  submitted: () => 'Sent the complaint',
  status_changed: (d) => `Status: ${COMPLAINT_STATUS[d.from as 'submitted']?.label ?? d.from} → ${COMPLAINT_STATUS[d.to as 'submitted']?.label ?? d.to}`,
  priority_changed: (d) => `Priority: ${labelOf(PRIORITIES, d.from)} → ${labelOf(PRIORITIES, d.to)}`,
  category_changed: (d) => `Category: ${labelOf(COMPLAINT_CATEGORIES, d.from)} → ${labelOf(COMPLAINT_CATEGORIES, d.to)}`,
  tags_changed: (d) => `Tags: ${(d.to as string[] | undefined)?.join(', ') || 'none'}`,
  assigned: (d) => (d.name ? `Assigned to ${d.name}` : 'Took this complaint'),
  unassigned: () => 'Removed the assignment',
  support_message: () => 'Wrote to the customer',
  customer_reply: () => 'Replied',
  support_note: () => 'Added an internal note',
  developer_note: () => 'Wrote a technical note',
  file_added: (d) => `Added the file ${d.name}${d.visibleToCustomer ? '' : ' (internal)'}`,
  escalated: (d) => `Escalated to the developer, ${labelOf(SEVERITIES, d.severity).toLowerCase()} severity`,
  dev_accepted: () => 'Took the technical ticket',
  dev_status: (d) => `Development: ${DEV_STATUS[d.from as 'received']?.label ?? d.from} → ${DEV_STATUS[d.to as 'received']?.label ?? d.to}`,
  dev_question: () => 'Asked support a technical question',
  dev_returned: (d) => (d.fixed ? 'Returned it with a fix to test' : 'Returned it without a fix'),
  dev_recalled: () => 'Took it back from the developer',
};
const ROLE: Record<string, string> = { CUSTOMER: 'Customer', SYSTEM: 'Automatic', SUPER_ADMIN: 'Super admin', ADMIN: 'Admin', SECURITY_ADMIN: 'Security admin', SUPPORT_ADMIN: 'Support admin', BILLING_ADMIN: 'Billing admin' };
export const roleName = (r: string) => ROLE[r] ?? r;

export function History({ events }: { events: StaffEvent[] }) {
  const [all, setAll] = useState(false);
  return (
    <Card>
      <CardHeader title="History" />
      <ol className="mt-2 divide-y divide-line">
        {(all ? events : events.slice(0, 8)).map((e) => (
          <li key={e.id} className="py-2 text-[13px]">
            <p className="text-ink wrap-anywhere">{EVENT[e.type]?.(e.details) ?? e.type}</p>
            <p className="text-xs text-ink-faint">{e.role === 'SYSTEM' ? roleName(e.role) : `${e.actor}, ${roleName(e.role)}`} · {when(e.atIso)}</p>
          </li>
        ))}
      </ol>
      {events.length > 8 && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${events.length}`}</Button>}
    </Card>
  );
}

export function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="space-y-3 text-[13px]">
      {rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-ink-muted">{k}</dt><dd className="text-ink wrap-anywhere whitespace-pre-line">{v}</dd></div>)}
    </dl>
  );
}

export const escalationFacts = (e: Escalation): Array<[string, ReactNode]> => [
  ['Description', e.description], ['Steps to repeat it', e.steps], ['Expected', e.expected], ['What happens instead', e.actual], ['Affected part', labelOf(COMPLAINT_FEATURES, e.feature)],
  ['Browser, system and device', e.environment], ['Error messages', e.errorDetails && <span className="font-mono text-xs">{e.errorDetails}</span>], ['Business impact', e.impact], ['What was changed', e.fixSummary], ['Deployment and how to test', e.deployment],
];

export function Entry({ tone, who, at, children }: { tone: 'customer' | 'support' | 'internal'; who: string; at: string; children: ReactNode }) {
  return (
    <li className={cx('flex', tone === 'customer' ? 'justify-start' : 'justify-end')}>
      <div className={cx('max-w-[92%] sm:max-w-[80%] rounded-2xl px-4 py-3', tone === 'customer' ? 'bg-sunken' : tone === 'support' ? 'bg-brand-soft' : 'bg-surface border border-dashed border-line-strong')}>
        <p className="text-xs text-ink-muted mb-1 flex flex-wrap items-center gap-1">{tone === 'internal' && <Lock className="size-3.5" />}<span>{who} · {when(at)}</span></p>
        <p className="text-sm text-ink leading-6 whitespace-pre-line wrap-anywhere" dir="auto">{children}</p>
      </div>
    </li>
  );
}

type Dialog = 'escalate' | 'resolve' | 'close' | 'recall';

function ComplaintDetail({ id, can, currentUid, onBack, onOpen }: { id: string; can: (p: string) => boolean; currentUid: string; onBack: () => void; onOpen: (id: string) => void }) {
  const [c, setC] = useState<StaffComplaint | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [mode, setMode] = useState<'reply' | 'support' | 'developer'>(can('complaints.manage') ? 'reply' : 'support');
  const [text, setText] = useState('');
  const [ask, setAsk] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [tags, setTags] = useState<string | null>(null);
  const working = useRef(false);
  const manage = can('complaints.manage');
  const { data: staff } = useLoad(() => (manage ? staffComplaintsApi.people() : Promise.resolve({ people: [] })), [manage]);

  const load = useCallback(async () => {
    if (working.current) return;
    try {
      const { complaint } = await staffComplaintsApi.get(id);
      if (!working.current) setC(complaint);
      setLoadError(null);
    } catch (e) {
      setLoadError(problemOf(e));
    }
  }, [id]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const act = async (run: () => Promise<{ complaint: StaffComplaint }>, done?: () => void) => {
    setBusy(true);
    working.current = true;
    setProblem(null);
    let failed = false;
    try {
      setC((await run()).complaint);
      done?.();
    } catch (e) {
      failed = true;
      setProblem(problemOf(e));
    }
    setBusy(false);
    working.current = false;
    if (failed) void load();
  };

  const back = <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack}>All complaints</Button>;
  if (!c) return <div className="space-y-4">{back}<LoadState loading={!loadError} error={loadError} onRetry={() => void load()} /></div>;

  const finished = DONE_STATUSES.includes(c.status);
  const active = c.escalations.find((e) => e.status !== 'returned') ?? null;
  const hasFix = c.escalations.some((e) => e.fixSummary);
  const canWrite = manage && c.status !== 'closed';
  const modes = [
    ...(manage ? [{ value: 'reply' as const, label: 'Reply to customer' }] : []),
    { value: 'support' as const, label: 'Internal note' },
    ...(active ? [{ value: 'developer' as const, label: 'To the developer' }] : []),
  ];
  const current = modes.some((m) => m.value === mode) ? mode : modes[0].value;
  const send = () =>
    act(async () => {
      for (let left = files; left.length; left = left.slice(1)) {
        await staffComplaintsApi.upload(id, left[0], current === 'reply');
        setFiles(left.slice(1));
      }
      return current === 'reply' ? staffComplaintsApi.message(id, text.trim(), ask && !finished) : staffComplaintsApi.note(id, current, text.trim());
    }, () => { setText(''); setAsk(false); });
  const thread = [
    { key: 'first', tone: 'customer' as const, who: c.customer.name, at: c.createdAtIso, body: c.description },
    ...c.messages.map((m) => ({ key: `m${m.id}`, tone: m.fromSupport ? ('support' as const) : ('customer' as const), who: m.fromSupport ? `${m.author} to the customer` : m.author, at: m.createdAtIso, body: m.body })),
    ...c.notes.map((n) => ({ key: `n${n.id}`, tone: 'internal' as const, who: `${n.kind === 'support' ? 'Internal note' : 'Technical note'} by ${n.author}, ${roleName(n.role)}`, at: n.createdAtIso, body: n.body })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const saveTags = () => tags !== null && act(() => staffComplaintsApi.update(id, { tags: tags.split(',').map((x) => x.trim()).filter(Boolean) }), () => setTags(null));

  return (
    <div className="space-y-4">
      {back}
      <Card>
        <div className="flex flex-col lg:flex-row lg:items-start gap-4 justify-between">
          <div className="min-w-0">
            <p className="text-xs font-mono text-ink-faint">{c.reference}</p>
            <h2 className="text-lg font-semibold text-ink wrap-anywhere mt-0.5">{c.subject}</h2>
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              <Badge tone={COMPLAINT_STATUS[c.status].tone}>{COMPLAINT_STATUS[c.status].label}</Badge>
              <PriorityBadge value={c.priority} />
              {active && <Badge tone={DEV_STATUS[active.status].tone}>Developer: {DEV_STATUS[active.status].label}</Badge>}
              {c.reopenCount > 0 && <Badge tone="elevated">Reopened {c.reopenCount === 1 ? 'once' : `${c.reopenCount} times`}</Badge>}
            </div>
          </div>
          {manage && (
            <div className="flex flex-wrap gap-2 shrink-0">
              {(c.status === 'submitted' || c.status === 'reopened') && <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => staffComplaintsApi.action(id, 'start'))}>Start review</Button>}
              {!finished && !active && <Button size="sm" icon={Terminal} disabled={busy} onClick={() => setDialog('escalate')}>Escalate to developer</Button>}
              {active && <Button size="sm" disabled={busy} onClick={() => setDialog('recall')}>Take back from developer</Button>}
              {!finished && !active && <Button size="sm" variant={c.status === 'awaiting_verification' ? 'primary' : 'secondary'} disabled={busy} onClick={() => setDialog('resolve')}>Resolve</Button>}
              {!finished && !active && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDialog('close')}>Close</Button>}
              {finished && <Button size="sm" disabled={busy} onClick={() => act(() => staffComplaintsApi.action(id, 'reopen'))}>Reopen</Button>}
            </div>
          )}
        </div>
        {c.status === 'awaiting_verification' && <Notice tone="elevated" className="mt-4">The developer says this is fixed. Test it yourself, then resolve it and tell the customer.</Notice>}
        {c.status === 'resolved' && <Notice tone="neutral" className="mt-4">The customer can confirm or reopen it. Without an answer it closes by itself.</Notice>}
        {problem && !dialog && <Notice tone="critical" icon={AlertCircle} className="mt-4">{problem}</Notice>}
      </Card>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] items-start">
        <div className="space-y-4 min-w-0">
          <Card>
            <CardHeader title="Conversation" description="Dashed entries are internal. The customer never sees them." />
            <ol className="space-y-3 mt-4">{thread.map((m) => <Entry key={m.key} tone={m.tone} who={m.who} at={m.at}>{m.body}</Entry>)}</ol>
            <div className="mt-5 pt-5 border-t border-line space-y-3">
              <SegmentedControl label="Write" value={current} onChange={setMode} options={modes} />
              {current === 'reply' && !canWrite ? <p className="text-[13px] text-ink-muted">Reopen this complaint to write to the customer.</p> : (
                <>
                  <Textarea aria-label={modes.find((m) => m.value === current)!.label} rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
                  <p className="text-xs text-ink-faint">{current === 'reply' ? 'The customer reads this and is told about it.' : current === 'support' ? 'Only staff who can open this complaint read this.' : 'The developer reads this and is told about it. The customer does not.'}</p>
                  {current === 'reply' && !finished && (
                    <label className="flex items-center gap-2.5 text-sm text-ink cursor-pointer"><input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} className="accent-brand" />I need an answer from the customer</label>
                  )}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    {canWrite ? <FilePicker files={files} onChange={setFiles} onProblem={setProblem} disabled={busy} already={c.files.filter((f) => f.fromStaff).length} /> : <span />}
                    <Button variant="primary" icon={Send} loading={busy && !dialog} disabled={text.trim().length < (current === 'reply' ? 1 : 2)} onClick={send}>{current === 'reply' ? 'Send to customer' : 'Save note'}</Button>
                  </div>
                </>
              )}
            </div>
          </Card>
          {c.escalations.map((e) => (
            <Card key={e.id}>
              <CardHeader title={e.summary} description={`Escalated by ${e.escalatedBy ?? 'a removed account'}, ${when(e.createdAtIso)}${e.assignee ? `. With ${e.assignee.name}` : ''}`} action={<Badge tone={DEV_STATUS[e.status].tone}>{DEV_STATUS[e.status].label}</Badge>} />
              <div className="mt-3 space-y-4"><SeverityBadge value={e.severity} /><Facts rows={escalationFacts(e)} /></div>
            </Card>
          ))}
        </div>
        <div className="space-y-4 min-w-0">
          <Card className="space-y-4">
            <Field label="Assigned to" htmlFor="cd-who">
              <Select id="cd-who" value={c.assigneeId ?? ''} disabled={!manage || busy} onChange={(e) => act(() => staffComplaintsApi.assign(id, e.target.value || null))}>
                <option value="">Nobody</option>
                {c.assigneeId && !staff?.people.some((p) => p.id === c.assigneeId) && <option value={c.assigneeId}>{c.assignee}</option>}
                {staff?.people.map((p) => <option key={p.id} value={p.id}>{p.id === currentUid ? `${p.name} (me)` : p.name}</option>)}
              </Select>
            </Field>
            <Field label="Priority" htmlFor="cd-pri"><Select id="cd-pri" value={c.priority} disabled={!manage || busy} onChange={(e) => act(() => staffComplaintsApi.update(id, { priority: e.target.value }))}>{PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</Select></Field>
            <Field label="Category" htmlFor="cd-cat"><Select id="cd-cat" value={c.category} disabled={!manage || busy} onChange={(e) => act(() => staffComplaintsApi.update(id, { category: e.target.value }))}>{COMPLAINT_CATEGORIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</Select></Field>
            <Field label="Tags" htmlFor="cd-tags" hint={manage ? 'Separate them with commas.' : undefined}>
              <Input id="cd-tags" value={tags ?? c.tags.join(', ')} disabled={!manage || busy} onChange={(e) => setTags(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveTags()} />
            </Field>
            {tags !== null && tags !== c.tags.join(', ') && <Button size="sm" onClick={saveTags} disabled={busy}>Save tags</Button>}
          </Card>
          <Card>
            <CardHeader title="Customer" />
            <div className="mt-3"><Facts rows={[['Name', c.customer.name], ['Email', c.customer.email], ['Account', [c.customer.accountType, c.customer.country, c.customer.suspended ? 'Suspended' : null].filter(Boolean).join(' · ')], ['Joined', when(c.customer.joinedAtIso)], ['Part of ChekueIT', labelOf(COMPLAINT_FEATURES, c.feature)], ['Browser and device', c.device]]} /></div>
          </Card>
          <Card>
            <CardHeader title="Same problem from others" />
            <p className="mt-2 text-[13px] text-ink-muted">{c.feature === 'not_sure' ? 'The customer was not sure which part it is about, so it is not compared with other complaints.' : c.similar.people ? `${c.similar.people} other ${c.similar.people === 1 ? 'person' : 'people'} complained about the same part and category in the last 30 days.` : 'Nobody else complained about this in the last 30 days.'}</p>
            <Links items={c.similar.complaints} onOpen={onOpen} />
          </Card>
          {c.previous.length > 0 && <Card><CardHeader title="Other complaints from this customer" /><Links items={c.previous} onOpen={onOpen} /></Card>}
          {c.files.length > 0 && <Card><CardHeader title="Files" /><div className="mt-1"><FileList files={c.files} onOpen={(f) => void staffComplaintsApi.open(id, f).catch((e) => setProblem(problemOf(e)))} note={(f) => [f.fromStaff ? (f.customerCanSee ? 'From support, customer can see it' : 'Internal') : 'From the customer', f.sharedWithDevelopers ? 'in the technical ticket' : ''].filter(Boolean).join(', ')} /></div></Card>}
          <History events={c.events} />
        </div>
      </div>
      {dialog === 'escalate' && <EscalateSheet c={c} busy={busy} problem={problem} onClose={() => { setDialog(null); setProblem(null); }} onSend={(body) => act(() => staffComplaintsApi.escalate(id, body), () => setDialog(null))} />}
      {dialog && dialog !== 'escalate' && (
        <TextSheet
          key={dialog}
          title={dialog === 'resolve' ? 'Resolve this complaint' : dialog === 'close' ? 'Close without a solution' : 'Take it back from the developer'}
          label={dialog === 'recall' ? 'Reason for the developer' : dialog === 'resolve' ? 'What was done, for the customer' : 'Reason for the customer'}
          confirm={dialog === 'resolve' ? 'Mark as resolved' : dialog === 'close' ? 'Close complaint' : 'Take it back'}
          check={dialog === 'resolve' && hasFix ? 'I tested the fix and it works' : null}
          busy={busy}
          problem={problem}
          onClose={() => { setDialog(null); setProblem(null); }}
          onSend={(message, tested) => act(() => (dialog === 'recall' ? staffComplaintsApi.recall(id, message) : staffComplaintsApi.action(id, dialog, { message, tested })), () => setDialog(null))}
        />
      )}
    </div>
  );
}

function Links({ items, onOpen }: { items: Array<{ id: string; reference: string; subject: string; status: StaffComplaint['status'] }>; onOpen: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="mt-2 divide-y divide-line">
      {items.map((p) => (
        <li key={p.id}>
          <button type="button" onClick={() => onOpen(p.id)} className="w-full text-start py-2 text-[13px] rounded-xl hover:bg-sunken">
            <span className="block text-ink truncate">{p.subject}</span>
            <span className="block text-xs text-ink-faint">{p.reference} · {COMPLAINT_STATUS[p.status].label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function TextSheet({ title, label, confirm, check, busy, problem, onClose, onSend }: { title: string; label: string; confirm: string; check: string | null; busy: boolean; problem: string | null; onClose: () => void; onSend: (text: string, checked: boolean) => void }) {
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);
  return (
    <Sheet open onClose={onClose} title={title} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} disabled={text.trim().length < 5 || (check !== null && !checked)} onClick={() => onSend(text.trim(), checked)}>{confirm}</Button></>}>
      <div className="space-y-4">
        <Field label={label} htmlFor="ts-text"><Textarea id="ts-text" rows={5} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        {check && <label className="flex items-center gap-2.5 text-sm text-ink cursor-pointer"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="accent-brand" />{check}</label>}
        {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      </div>
    </Sheet>
  );
}

function EscalateSheet({ c, busy, problem, onClose, onSend }: { c: StaffComplaint; busy: boolean; problem: string | null; onClose: () => void; onSend: (body: Record<string, unknown>) => void }) {
  const [f, setF] = useState({ summary: c.subject, description: c.description, steps: '', expected: '', actual: '', feature: c.feature, environment: c.device ?? '', errorDetails: '', severity: 'medium', impact: '' });
  const [files, setFiles] = useState<string[]>(c.files.map((x) => x.id));
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const area = (key: 'description' | 'steps' | 'expected' | 'actual' | 'errorDetails' | 'impact', label: string, rows: number, max: number, optional = true) => (
    <Field label={label} optional={optional} htmlFor={`es-${key}`}><Textarea id={`es-${key}`} rows={rows} maxLength={max} value={f[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  );
  return (
    <Sheet
      open
      onClose={onClose}
      size="lg"
      title="Escalate to developer"
      description="This goes to the Super admin. The customer sees only that the technical team has it."
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} disabled={f.summary.trim().length < 5 || f.description.trim().length < 10} onClick={() => onSend({ ...f, files })}>Escalate</Button></>}
    >
      <div className="space-y-4">
        <Field label="Summary" htmlFor="es-summary"><Input id="es-summary" maxLength={200} value={f.summary} onChange={(e) => set({ summary: e.target.value })} /></Field>
        {area('description', 'Description', 4, 4000, false)}
        {area('steps', 'Steps to repeat it', 3, 4000)}
        <div className="grid gap-4 sm:grid-cols-2">
          {area('expected', 'What should happen', 2, 2000)}
          {area('actual', 'What happens instead', 2, 2000)}
          <Field label="Affected part" htmlFor="es-feature"><Select id="es-feature" value={f.feature} onChange={(e) => set({ feature: e.target.value })}>{COMPLAINT_FEATURES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
          <Field label="Severity" htmlFor="es-severity"><Select id="es-severity" value={f.severity} onChange={(e) => set({ severity: e.target.value })}>{SEVERITIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
        </div>
        <Field label="Browser, system and device" optional htmlFor="es-env"><Input id="es-env" maxLength={500} value={f.environment} onChange={(e) => set({ environment: e.target.value })} /></Field>
        {area('errorDetails', 'Error messages', 3, 6000)}
        {area('impact', 'Business impact', 2, 1000)}
        {c.files.length > 0 && (
          <fieldset>
            <legend className="text-[13px] font-medium text-ink mb-2">Files to include</legend>
            <div className="space-y-2">
              {c.files.map((x) => <label key={x.id} className="flex items-center gap-2.5 text-[13px] text-ink cursor-pointer"><input type="checkbox" className="accent-brand" checked={files.includes(x.id)} onChange={(e) => setFiles((l) => (e.target.checked ? [...l, x.id] : l.filter((y) => y !== x.id)))} /><span className="truncate">{x.name}</span></label>)}
            </div>
          </fieldset>
        )}
        {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
      </div>
    </Sheet>
  );
}
