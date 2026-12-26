import { useEffect, useState, type ReactNode } from 'react';
import { ACCOUNT_TYPES, INSTITUTION_CATEGORIES, REGISTRATION_SCHEMES, type Option } from '../../shared/onboarding';
import { APPLICATION_CATEGORIES, APPLICATION_STATUS, DOCUMENT_KINDS, isInstitutionCategory, type ApplicationStatus } from '../../shared/orgApplication';
import { adminOrgRequestApi, type OrgRequest, type RequestDecision } from '../../lib/orgApplicationApi';
import { AlertCircle, Building2, FileText, Search } from '../ui/icons';
import { Badge, Button, Card, EmptyState, Field, Input, Notice, Select, Sheet, Skeleton, Textarea } from '../ui/primitives';
import { LoadState, Pager, useLoad, when } from './shared';

const label = (list: Option[], v: string | null | undefined) => (v ? list.find((o) => o.value === v)?.label ?? v : '—');
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const FILTERS: Array<[string, string]> = [['queue', 'To review'], ...(['pending_review', 'under_review', 'more_info_required', 'approved', 'rejected', 'withdrawn'] as ApplicationStatus[]).map((s): [string, string] => [s, APPLICATION_STATUS[s].label]), ['', 'All']];

export function OrgRequestsTab({ can, currentUid }: { can: (p: string) => boolean; currentUid: string }) {
  const [typed, setTyped] = useState('');
  const [f, setF] = useState({ q: '', status: 'queue', category: '', from: '', to: '' });
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const change = (patch: Partial<typeof f>) => {
    setOffset(0);
    setF((x) => ({ ...x, ...patch }));
  };
  useEffect(() => {
    const timer = setTimeout(() => typed.trim() !== f.q && change({ q: typed.trim() }), 300);
    return () => clearTimeout(timer);
  }, [typed, f.q]);
  const { data, error, loading, reload } = useLoad(() => adminOrgRequestApi.list({ ...f, limit: 25, offset }), [f, offset]);
  return (
    <div className="space-y-4">
      {!can('organisations.review') && <Notice tone="neutral" icon={AlertCircle}>Read-only: admins and super admins decide these requests. Files and internal notes are only for them.</Notice>}
      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Search" htmlFor="req-q"><Input id="req-q" leadingIcon={Search} placeholder="Name, email or reference" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
          <Field label="Status" htmlFor="req-status"><Select id="req-status" value={f.status} onChange={(e) => change({ status: e.target.value })}>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Category" htmlFor="req-cat"><Select id="req-cat" value={f.category} onChange={(e) => change({ category: e.target.value })}><option value="">All</option>{APPLICATION_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
          <Field label="Submitted from" htmlFor="req-from"><Input id="req-from" type="date" value={f.from} max={f.to || undefined} onChange={(e) => change({ from: e.target.value })} /></Field>
          <Field label="Submitted to" htmlFor="req-to"><Input id="req-to" type="date" value={f.to} min={f.from || undefined} onChange={(e) => change({ to: e.target.value })} /></Field>
        </div>
      </Card>
      {!data || error ? (
        <LoadState loading={loading} error={error} onRetry={reload} />
      ) : data.requests.length === 0 ? (
        <Card><EmptyState icon={Building2} title={f.status === 'queue' && !f.q ? 'No requests to review' : 'No matching requests'} description="People who apply for a business or institution account appear here." /></Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {data.requests.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpenId(r.id)} className="w-full text-start py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 rounded-2xl hover:bg-sunken sm:px-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink wrap-anywhere">{r.legalName}</span>
                    <span className="block text-[13px] text-ink-muted wrap-anywhere">{r.fullName} · {r.applicantEmail}</span>
                    <span className="block text-xs text-ink-faint">{r.reference} · {when(r.submittedAtIso)}</span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    <Badge>{label(APPLICATION_CATEGORIES, r.category)}</Badge>
                    <Badge tone={APPLICATION_STATUS[r.status].tone}>{APPLICATION_STATUS[r.status].label}</Badge>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Pager total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} />
        </Card>
      )}
      {openId && <RequestSheet id={openId} can={can} currentUid={currentUid} onClose={() => { setOpenId(null); reload(); }} />}
    </div>
  );
}

function Rows({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="rounded-2xl border border-line divide-y divide-line text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-1 sm:grid-cols-[9rem_1fr] gap-x-3 px-4 py-2.5">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="text-ink min-w-0 wrap-anywhere whitespace-pre-line">{v || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
const Heading = ({ children }: { children: ReactNode }) => <h3 className="text-sm font-semibold text-ink mb-2">{children}</h3>;

const ACTION: Record<RequestDecision, { button: string; confirm: string; hint: string }> = {
  start_review: { button: 'Start review', confirm: 'Start review', hint: '' },
  request_info: { button: 'Request information', confirm: 'Send request', hint: 'The applicant sees this and can edit and submit again.' },
  approve: { button: 'Approve', confirm: 'Approve application', hint: 'Optional. The applicant sees this.' },
  reject: { button: 'Reject', confirm: 'Reject application', hint: 'Required. The applicant sees this reason.' },
};

function RequestSheet({ id, can, currentUid, onClose }: { id: string; can: (p: string) => boolean; currentUid: string; onClose: () => void }) {
  const { data, error, loading, reload } = useLoad(() => adminOrgRequestApi.get(id), [id]);
  const [fresh, setFresh] = useState<OrgRequest | null>(null);
  const [pending, setPending] = useState<RequestDecision | null>(null);
  const [text, setText] = useState('');
  const [verified, setVerified] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setFresh(null), [data]);
  const r = fresh ?? data?.request ?? null;

  const act = async (run: () => Promise<{ request: OrgRequest }>, done: () => void) => {
    setBusy(true);
    setProblem(null);
    try {
      setFresh((await run()).request);
      done();
    } catch (e) {
      setProblem(message(e));
      if ((e as { code?: string }).code === 'changed') reload();
    } finally {
      setBusy(false);
    }
  };
  const decide = (decision: RequestDecision) =>
    act(() => adminOrgRequestApi.decide(id, { decision, version: r!.version, message: text.trim() || undefined, verified: decision === 'approve' && verified }), () => { setPending(null); setText(''); setVerified(false); });

  const own = r?.userId === currentUid;
  const mayApprove = !!r && can('organisations.approve') && (!isInstitutionCategory(r.category) || can('institutions.manage'));
  const reviewer = can('organisations.review');
  const actions: RequestDecision[] = !r || own || !reviewer ? [] : r.status === 'pending_review' ? ['start_review', 'request_info', 'reject', 'approve'] : r.status === 'under_review' ? ['request_info', 'reject', 'approve'] : r.status === 'more_info_required' ? ['reject'] : [];
  const needsText = pending === 'request_info' || pending === 'reject';

  return (
    <Sheet
      open
      onClose={onClose}
      size="lg"
      title={r?.legalName ?? 'Application'}
      description={r ? r.reference : undefined}
      footer={
        pending ? (
          <>
            <Button onClick={() => { setPending(null); setProblem(null); }} disabled={busy}>Back</Button>
            <Button variant={pending === 'reject' ? 'danger' : 'primary'} loading={busy} disabled={needsText && text.trim().length < 5} onClick={() => decide(pending)}>{ACTION[pending].confirm}</Button>
          </>
        ) : actions.length ? (
          <>
            {actions.filter((a) => a !== 'approve' || mayApprove).map((a) => (
              <Button key={a} size="sm" variant={a === 'approve' ? 'primary' : a === 'reject' ? 'ghost' : 'secondary'} disabled={busy} onClick={() => (a === 'start_review' ? decide(a) : (setProblem(null), setPending(a)))}>{ACTION[a].button}</Button>
            ))}
          </>
        ) : undefined
      }
    >
      {!r ? (
        error ? <LoadState loading={loading} error={error} onRetry={reload} /> : <Skeleton className="h-64" />
      ) : pending ? (
        <div className="space-y-4">
          {pending === 'approve' && (
            <>
              <p className="text-sm text-ink-muted leading-6">{r.fullName} becomes the owner of {r.legalName} and gets the organisation workspace. They keep their sign-in, history and personal data.</p>
              <label className="flex items-start gap-3 text-sm text-ink rounded-2xl border border-line p-4 cursor-pointer">
                <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} className="mt-1 accent-brand" />
                <span>
                  Also mark the organisation as verified
                  <span className="block text-[13px] text-ink-muted leading-5">Its public page and registered documents then count as confirmed. Leave this off to decide later under Organisations.</span>
                </span>
              </label>
            </>
          )}
          <Field label={pending === 'reject' ? 'Reason' : 'Message to the applicant'} optional={!needsText} hint={ACTION[pending].hint} htmlFor="req-message">
            <Textarea id="req-message" rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          </Field>
          {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={APPLICATION_STATUS[r.status].tone}>{APPLICATION_STATUS[r.status].label}</Badge>
            <Badge>{label(APPLICATION_CATEGORIES, r.category)}</Badge>
            {r.accountSuspended && <Badge tone="critical">Account suspended</Badge>}
          </div>
          {own && <Notice tone="elevated" icon={AlertCircle}>This is your own application. Another administrator must review it.</Notice>}
          {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}
          <section><Heading>Applicant</Heading><Rows rows={[['Full name', r.fullName], ['Email', r.applicantEmail], ['Phone', r.phone], ['Position', r.jobTitle], ['Account type', label(ACCOUNT_TYPES, r.currentAccountType)], ['Joined', when(r.accountCreatedAtIso)]]} /></section>
          <section><Heading>Organisation</Heading><Rows rows={[
            ['Name', r.legalName],
            ...(r.institutionCategory ? ([['Institution type', label(INSTITUTION_CATEGORIES, r.institutionCategory)]] as Array<[string, ReactNode]>) : []),
            ['Location', [r.city, r.region, r.country].filter(Boolean).join(', ')], ['Website', r.website], ['Email', r.email],
            ['Registration', r.registrationNumber ? `${label(REGISTRATION_SCHEMES, r.registrationScheme)}: ${r.registrationNumber}` : 'No number given'], ['What it does', r.description], ['Why they apply', r.reason],
          ]} /></section>
          <section>
            <Heading>Evidence</Heading>
            <Rows rows={[['Authority', r.authorityEvidence], ['More information', r.additionalInfo]]} />
            {r.documents.length === 0 ? <p className="text-[13px] text-ink-muted mt-2">No files attached.</p> : (
              <ul className="mt-2 rounded-2xl border border-line divide-y divide-line">
                {r.documents.map((d) => (
                  <li key={d.id} className="px-4 py-2.5 flex items-center gap-3 text-[13px]">
                    <FileText className="size-4.5 text-ink-faint shrink-0" />
                    <span className="min-w-0 flex-1"><span className="block text-ink truncate">{d.name}</span><span className="text-ink-faint">{label(DOCUMENT_KINDS, d.kind)}</span></span>
                    {reviewer && <Button size="sm" onClick={() => adminOrgRequestApi.openDocument(id, d.id, d.name).catch((e) => setProblem(message(e)))}>Download</Button>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {reviewer && <section>
            <Heading>Internal notes</Heading>
            <p className="text-[13px] text-ink-muted mb-2">Only administrators see these.</p>
            {r.notes.length > 0 && <ul className="mb-3 divide-y divide-line">{r.notes.map((n) => <li key={n.id} className="py-2 text-[13px]"><p className="text-ink whitespace-pre-line wrap-anywhere">{n.note}</p><p className="text-xs text-ink-faint">{n.author ?? 'Unknown'} · {when(n.createdAtIso)}</p></li>)}</ul>}
            <Textarea aria-label="New internal note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" className="mt-2" disabled={busy || note.trim().length < 2} onClick={() => act(() => adminOrgRequestApi.note(id, note.trim()), () => setNote(''))}>Add note</Button>
          </section>}
          <section>
            <Heading>History</Heading>
            <ol className="divide-y divide-line">{r.history.map((h, i) => <li key={i} className="py-2 text-[13px]"><p className="text-ink">{APPLICATION_STATUS[h.status].label} <span className="text-ink-faint">· {h.byAdmin ? h.actorEmail ?? 'Administrator' : 'Applicant'} · {when(h.atIso)}</span></p>{h.message && <p className="text-ink-muted wrap-anywhere whitespace-pre-line">{h.message}</p>}</li>)}</ol>
          </section>
        </div>
      )}
    </Sheet>
  );
}
