/** Support: my complaints, sending one, and the conversation with the support team. */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { relativeTime } from '../lib/clipboard';
import { complaintsApi } from '../lib/complaintsApi';
import { useSection } from '../lib/router';
import { COMPLAINT_CATEGORIES, COMPLAINT_FEATURES, COMPLAINT_STATUS, USER_PRIORITIES, type MyComplaint } from '../shared/complaints';
import { LoadState, useLoad, when } from './admin/shared';
import { FileList, FilePicker } from './support/FilePicker';
import { AlertCircle, ArrowLeft, CheckCircle2, ChevronRight, MessageSquarePlus, Plus, Send } from './ui/icons';
import { Badge, Button, Card, CardHeader, ConfirmDialog, cx, EmptyState, Field, Input, Notice, PageHeader, SegmentedControl, Select, Textarea } from './ui/primitives';

const problemOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const labelOf = (list: Array<{ value: string; label: string }>, v: string) => list.find((o) => o.value === v)?.label ?? v;

export function SupportView() {
  const [[section], open] = useSection('support');
  if (section === 'new') return <NewComplaint onCancel={() => open()} onSent={(id) => open(id)} />;
  if (section) return <Conversation key={section} id={section} onBack={() => open()} />;
  return <MyComplaints onOpen={open} />;
}

function MyComplaints({ onOpen }: { onOpen: (id: string) => void }) {
  const { data, error, loading, reload } = useLoad(() => complaintsApi.list(), []);
  const [show, setShow] = useState<'open' | 'done'>('open');
  const all = data?.complaints ?? [];
  const done = (s: string) => s === 'resolved' || s === 'closed';
  const list = all.filter((c) => done(c.status) === (show === 'done'));
  const submit = <Button variant="primary" icon={Plus} onClick={() => onOpen('new')}>Submit a complaint</Button>;
  return (
    <div className="space-y-5">
      <PageHeader title="Support" description="Tell us what went wrong. You can follow every complaint here and talk to our support team." actions={all.length ? submit : undefined} />
      {!data ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : all.length === 0 ? (
        <Card><EmptyState icon={MessageSquarePlus} title="No complaints yet" description="When something does not work, send it here and we will answer you on this page." action={submit} /></Card>
      ) : (
        <>
          <SegmentedControl label="Show" value={show} onChange={setShow} options={[{ value: 'open', label: 'Open' }, { value: 'done', label: 'Resolved and closed' }]} />
          <Card>
            {list.length === 0 ? <p className="py-6 text-center text-[13px] text-ink-muted">{show === 'open' ? 'You have no open complaints.' : 'Nothing has been resolved yet.'}</p> : (
              <ul className="divide-y divide-line">
                {list.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => onOpen(c.id)} className="w-full text-start py-3.5 sm:px-3 flex items-center gap-3 rounded-2xl hover:bg-sunken">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          {c.unread && <span className="size-2 rounded-full bg-brand shrink-0" role="img" aria-label="New message" />}
                          <span className={cx('text-sm text-ink truncate', c.unread ? 'font-semibold' : 'font-medium')} translate="no">{c.subject}</span>
                        </span>
                        <span className="block text-xs text-ink-faint mt-0.5"><span className="font-mono">{c.reference}</span> · {relativeTime(c.updatedAtIso)}</span>
                        <span className="sm:hidden inline-block mt-1.5"><Badge tone={COMPLAINT_STATUS[c.status].tone}>{COMPLAINT_STATUS[c.status].customer}</Badge></span>
                      </span>
                      <span className="hidden sm:inline"><Badge tone={COMPLAINT_STATUS[c.status].tone}>{COMPLAINT_STATUS[c.status].customer}</Badge></span>
                      <ChevronRight className="size-4 text-ink-faint shrink-0" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

const Back = ({ onClick }: { onClick: () => void }) => <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onClick}>My complaints</Button>;

function NewComplaint({ onCancel, onSent }: { onCancel: () => void; onSent: (id: string) => void }) {
  const [f, setF] = useState({ category: '', feature: '', priority: 'normal', subject: '', description: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field?: string; text: string } | null>(null);
  /** Set once the complaint exists, so trying again after a failed file never sends it twice. */
  const [sent, setSent] = useState<string | null>(null);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const errorOf = (field: string) => (problem?.field === field ? problem.text : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    let id = sent;
    try {
      if (!id) {
        id = (await complaintsApi.submit(f)).complaint.id;
        setSent(id);
      }
      for (let left = files; left.length; left = left.slice(1)) {
        await complaintsApi.upload(id, left[0]);
        setFiles(left.slice(1));
      }
      onSent(id);
    } catch (err) {
      setProblem({ field: (err as { field?: string }).field, text: problemOf(err) });
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5 max-w-3xl">
      <Back onClick={onCancel} />
      <PageHeader title="Submit a complaint" description="The more you tell us, the faster we can help." />
      <Card>
        <form onSubmit={submit} className="space-y-5">
          <fieldset disabled={Boolean(sent) || busy} className="space-y-5 min-w-0">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="What is it about?" htmlFor="cmp-category" error={errorOf('category')}>
                <Select id="cmp-category" value={f.category} onChange={(e) => set({ category: e.target.value })}>
                  <option value="">Choose one</option>
                  {COMPLAINT_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
              <Field label="Which part of ChekueIT?" htmlFor="cmp-feature" error={errorOf('feature')}>
                <Select id="cmp-feature" value={f.feature} onChange={(e) => set({ feature: e.target.value })}>
                  <option value="">Choose one</option>
                  {COMPLAINT_FEATURES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="How much does it affect you?" htmlFor="cmp-priority" error={errorOf('priority')}>
              <Select id="cmp-priority" value={f.priority} onChange={(e) => set({ priority: e.target.value })}>
                {USER_PRIORITIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label="Subject" htmlFor="cmp-subject" error={errorOf('subject')}>
              <Input id="cmp-subject" value={f.subject} maxLength={140} onChange={(e) => set({ subject: e.target.value })} />
            </Field>
            <Field label="What happened?" htmlFor="cmp-description" error={errorOf('description')} hint="Say what you did, what you expected and what you saw. Never include passwords, PINs, OTPs or card numbers.">
              <Textarea id="cmp-description" rows={7} value={f.description} maxLength={4000} onChange={(e) => set({ description: e.target.value })} />
            </Field>
          </fieldset>
          <Field label="Screenshots or documents" optional hint="Images, PDF or short videos, up to 10 MB each. Only you and our staff can open them." error={errorOf('files')}>
            <FilePicker files={files} onChange={setFiles} disabled={busy} onProblem={(text) => setProblem(text ? { field: 'files', text } : null)} />
          </Field>
          {sent && problem && <Notice tone="elevated" icon={AlertCircle}>Your complaint was sent, but a file was not. Try again, or remove the file and open your complaint.</Notice>}
          {problem && !['category', 'feature', 'priority', 'subject', 'description', 'files'].includes(problem.field ?? '') && <Notice tone="critical" icon={AlertCircle}>{problem.text}</Notice>}
          <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
            {!sent && <Button onClick={onCancel} disabled={busy}>Cancel</Button>}
            <Button type="submit" variant="primary" loading={busy} disabled={!sent && (!f.category || !f.feature || f.subject.trim().length < 3 || f.description.trim().length < 10)}>{sent ? (files.length ? 'Send files again' : 'Open your complaint') : 'Submit complaint'}</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

function Bubble({ mine, who, at, children }: { mine: boolean; who: string; at: string; children: ReactNode }) {
  return (
    <li className={cx('flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cx('max-w-[88%] sm:max-w-[75%] rounded-2xl px-4 py-3', mine ? 'bg-brand-soft' : 'bg-sunken')}>
        <p className="text-xs text-ink-muted mb-1"><span className="font-medium text-ink">{who}</span> · {relativeTime(at)}</p>
        <p className="text-sm text-ink leading-6 whitespace-pre-line wrap-anywhere" translate="no" dir="auto">{children}</p>
      </div>
    </li>
  );
}

function Conversation({ id, onBack }: { id: string; onBack: () => void }) {
  const [c, setC] = useState<MyComplaint | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const working = useRef(false);

  const load = useCallback(async () => {
    if (working.current) return;
    try {
      const { complaint } = await complaintsApi.get(id);
      if (!working.current) setC(complaint);
      setLoadError(null);
    } catch (e) {
      setLoadError(problemOf(e));
    }
  }, [id]);
  // New replies appear without a reload, only while the page is being looked at.
  useEffect(() => {
    void load();
    const check = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = window.setInterval(check, 20_000);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [load]);

  const act = async (run: () => Promise<{ complaint: MyComplaint }>, done?: () => void) => {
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
  const reply = () =>
    act(async () => {
      for (let left = files; left.length; left = left.slice(1)) { // before the message, so support finds them with it
        await complaintsApi.upload(id, left[0]);
        setFiles(left.slice(1));
      }
      return complaintsApi.reply(id, text.trim());
    }, () => setText(''));

  if (!c) return <div className="space-y-5"><Back onClick={onBack} /><LoadState loading={!loadError} error={loadError} onRetry={() => void load()} /></div>;
  const status = COMPLAINT_STATUS[c.status];
  const open = (f: { id: string; name: string }) => complaintsApi.open(id, f).catch((e) => setProblem(problemOf(e)));
  return (
    <div className="space-y-5">
      <Back onClick={onBack} />
      <PageHeader eyebrow={<span className="font-mono" translate="no">{c.reference}</span>} title={<span translate="no" className="wrap-anywhere">{c.subject}</span>} actions={<Badge tone={status.tone}>{status.customer}</Badge>} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] items-start">
        <Card className="min-w-0">
          <Notice tone={c.status === 'awaiting_user' || c.status === 'reopened' ? 'elevated' : 'neutral'}>{status.text}</Notice>
          <ol className="space-y-3 mt-5" aria-label="Conversation">
            <Bubble mine who="You" at={c.createdAtIso}>{c.description}</Bubble>
            {c.messages.map((m) => <Bubble key={m.id} mine={!m.fromSupport} who={m.fromSupport ? 'ChekueIT Support' : 'You'} at={m.createdAtIso}>{m.body}</Bubble>)}
          </ol>
          {problem && <Notice tone="critical" icon={AlertCircle} className="mt-4">{problem}</Notice>}
          {c.canReply && (
            <div className="mt-5 pt-5 border-t border-line space-y-3">
              <Field label="Your reply" htmlFor="cmp-reply"><Textarea id="cmp-reply" rows={3} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <FilePicker files={files} onChange={setFiles} onProblem={setProblem} disabled={busy} already={c.files.filter((f) => !f.fromStaff).length} />
                <Button variant="primary" icon={Send} loading={busy} disabled={!text.trim()} onClick={reply}>Send reply</Button>
              </div>
            </div>
          )}
          {(c.canConfirm || c.canReopen) && (
            <div className="mt-5 pt-5 border-t border-line space-y-3">
              {c.canConfirm && !reopening && <p className="text-sm font-medium text-ink">Is the problem solved?</p>}
              {reopening ? (
                <>
                  <Field label="What is still wrong?" htmlFor="cmp-reopen"><Textarea id="cmp-reopen" rows={3} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} autoFocus /></Field>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" loading={busy} disabled={text.trim().length < 5} onClick={() => act(() => complaintsApi.reopen(id, text.trim()), () => { setText(''); setReopening(false); })}>Reopen complaint</Button>
                    <Button disabled={busy} onClick={() => setReopening(false)}>Cancel</Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {c.canConfirm && <Button variant="primary" icon={CheckCircle2} disabled={busy} onClick={() => setConfirming(true)}>Yes, close it</Button>}
                  <Button disabled={busy} onClick={() => setReopening(true)}>{c.canConfirm ? 'No, reopen it' : 'Reopen this complaint'}</Button>
                </div>
              )}
              {c.closesAtIso && !reopening && <p className="text-xs text-ink-faint">If we do not hear from you, it closes by itself on {new Date(c.closesAtIso).toLocaleDateString(undefined, { dateStyle: 'long' })}.</p>}
            </div>
          )}
        </Card>
        <div className="space-y-4 min-w-0">
          <Card>
            <CardHeader title="Details" />
            <dl className="mt-3 space-y-3 text-[13px]">
              {([['About', labelOf(COMPLAINT_CATEGORIES, c.category)], ['Part of ChekueIT', labelOf(COMPLAINT_FEATURES, c.feature)], ['Sent', when(c.createdAtIso)]] as const).map(([k, v]) => <div key={k}><dt className="text-ink-muted">{k}</dt><dd className="text-ink">{v}</dd></div>)}
            </dl>
          </Card>
          {c.files.length > 0 && <Card><CardHeader title="Files" /><div className="mt-1"><FileList files={c.files} onOpen={open} note={(f) => (f.fromStaff ? 'From support' : null)} /></div></Card>}
          <Card>
            <CardHeader title="Progress" />
            <ol className="mt-3 space-y-3">
              {c.history.map((h, i) => (
                <li key={i} className="flex gap-3 text-[13px]">
                  <span className={cx('size-2 rounded-full mt-1.5 shrink-0', i === c.history.length - 1 ? 'bg-brand' : 'bg-line-strong')} />
                  <span><span className="block text-ink">{COMPLAINT_STATUS[h.status].customer}</span><span className="block text-xs text-ink-faint">{when(h.atIso)}</span></span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
      <ConfirmDialog open={confirming} title="Close this complaint?" tone="primary" confirmLabel="Close complaint" description="You can still read it, and reopen it for a while if the problem comes back." onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); void act(() => complaintsApi.confirm(id)); }} />
    </div>
  );
}
