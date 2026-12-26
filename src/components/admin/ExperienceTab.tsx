import { useEffect, useState, type ReactNode } from 'react';
import { ACCOUNT_TYPES, type AccountType, type Option } from '../../shared/onboarding';
import { CATEGORY_QUESTIONS, EASE, EXPECTATIONS, HELPFULNESS, MIN_SAMPLE, percent, RECOMMENDATION, STAR_LABELS, YES_NO, type Share } from '../../shared/experienceFeedback';
import { adminExperienceApi, type AdminExperience } from '../../lib/experienceApi';
import { AlertCircle, Download, MessageSquarePlus, Search } from '../ui/icons';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select } from '../ui/primitives';
import { Stars } from '../ui/StarRating';
import { LoadState, Pager, useLoad, when } from './shared';

const label = (list: Option[], v: string | null | undefined) => (v ? list.find((o) => o.value === v)?.label ?? v : null);
const typeLabel = (t: AccountType) => ({ personal: 'Personal', developer: 'Developers', business: 'Businesses', institution: 'Institutions' })[t];
const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** One series in one colour; every bar carries its own value, so nothing depends on colour or hover. */
function Bars({ title, description, rows, max, empty }: { title: string; description?: string; rows: Array<{ label: string; value: number | null; text: string }>; max?: number; empty: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value ?? 0));
  const none = rows.every((r) => !r.value);
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {none ? <p className="text-[13px] text-ink-muted mt-3">{empty}</p> : (
        <ul className="mt-4 space-y-3">
          {rows.map((r) => (
            <li key={r.label} className="text-[13px]">
              <div className="flex justify-between gap-3"><span className="text-ink min-w-0">{r.label}</span><span className="text-ink-muted tabular-nums shrink-0">{r.text}</span></div>
              <div className="h-2 rounded-full bg-sunken mt-1.5 overflow-hidden" aria-hidden="true"><div className="h-full rounded-full bg-brand" style={{ width: `${((r.value ?? 0) / top) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
function Tile({ title, value, sub }: { title: string; value: ReactNode; sub: ReactNode }) {
  return <Card className="min-w-0"><p className="text-[13px] text-ink-muted">{title}</p><p className="text-2xl font-semibold text-ink mt-1 tabular-nums">{value}</p><p className="text-xs text-ink-faint mt-1">{sub}</p></Card>;
}
/** A percentage only when enough people answered; otherwise the plain count. */
const shareTile = (title: string, s: Share, what: string) => (
  <Tile title={title} value={s.percent !== null ? `${s.percent}%` : s.answered ? `${s.count} of ${s.answered}` : '—'} sub={s.percent !== null ? `${s.count} of ${s.answered} ${what}` : s.answered ? `Too few answers for a percentage (needs ${MIN_SAMPLE})` : 'No answers yet'} />
);
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

export function ExperienceTab({ can }: { can: (p: string) => boolean }) {
  const [typed, setTyped] = useState('');
  const [f, setF] = useState({ q: '', type: '', rating: '', from: '', to: '', status: '' });
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const change = (patch: Partial<typeof f>) => {
    setOffset(0);
    setF((x) => ({ ...x, ...patch }));
  };
  useEffect(() => {
    const timer = setTimeout(() => typed.trim() !== f.q && change({ q: typed.trim() }), 300);
    return () => clearTimeout(timer);
  }, [typed, f.q]);
  const stats = useLoad(() => adminExperienceApi.summary(f), [f]);
  const list = useLoad(() => adminExperienceApi.list({ ...f, limit: 25, offset }), [f, offset]);
  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await run();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const s = stats.data?.summary;
  const results = stats.data?.results;
  const answered = results ? results.yes + results.no : 0;
  const p = stats.data?.prompts;
  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Field label="Search comments" htmlFor="xf-q"><Input id="xf-q" leadingIcon={Search} value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
          <Field label="Account type" htmlFor="xf-type"><Select id="xf-type" value={f.type} onChange={(e) => change({ type: e.target.value })}><option value="">All</option>{ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{typeLabel(t.value)}</option>)}</Select></Field>
          <Field label="Rating" htmlFor="xf-rating">
            <Select id="xf-rating" value={f.rating} onChange={(e) => change({ rating: e.target.value })}>
              <option value="">All</option><option value="low">Low (1–2)</option><option value="positive">Positive (4–5)</option>
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n}: {STAR_LABELS[n - 1]}</option>)}
            </Select>
          </Field>
          <Field label="Status" htmlFor="xf-status"><Select id="xf-status" value={f.status} onChange={(e) => change({ status: e.target.value })}><option value="">All</option><option value="new">New</option><option value="reviewed">Reviewed</option></Select></Field>
          <Field label="From" htmlFor="xf-from"><Input id="xf-from" type="date" value={f.from} max={f.to || undefined} onChange={(e) => change({ from: e.target.value })} /></Field>
          <Field label="To" htmlFor="xf-to"><Input id="xf-to" type="date" value={f.to} min={f.from || undefined} onChange={(e) => change({ to: e.target.value })} /></Field>
        </div>
        {can('user_feedback.manage') && !!list.data?.total && <div className="mt-4 flex justify-end"><Button size="sm" icon={Download} loading={busy} onClick={() => act(() => adminExperienceApi.export(f))}>Export CSV</Button></div>}
      </Card>
      {!can('user_feedback.manage') && <Notice tone="neutral" icon={AlertCircle}>Read-only: only a super admin can export feedback or mark it as reviewed.</Notice>}
      {problem && <Notice tone="critical" icon={AlertCircle}>{problem}</Notice>}

      {!s || stats.error ? <LoadState loading={stats.loading} error={stats.error} onRetry={stats.reload} /> : s.total === 0 ? (
        <Card><EmptyState icon={MessageSquarePlus} title="No feedback matches" description="Ratings sent from the app appear here. Nothing is estimated." /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tile title="Responses" value={stats.data!.matching} sub={stats.data!.matching > s.total ? `Totals use the latest ${s.total}` : 'Matching these filters'} />
            <Tile title="Average rating" value={`${s.average} / 5`} sub={`From ${people(s.total)}`} />
            {shareTile('Satisfied (4–5 stars)', s.satisfied, 'ratings')}
            {shareTile('Expectations met', s.expectationsMet, 'answers')}
          </div>
          {s.total < MIN_SAMPLE && <Notice tone="neutral" icon={AlertCircle}>Only {people(s.total)} answered, so read these numbers with care.</Notice>}
          <div className="grid gap-4 lg:grid-cols-2">
            <Bars title="Star ratings" empty="No ratings yet." rows={s.stars.map((x) => ({ label: `${x.rating}: ${STAR_LABELS[x.rating - 1]}`, value: x.count, text: String(x.count) }))} />
            <Bars title="Average rating by account type" max={5} empty="No ratings yet." rows={s.byType.map((x) => ({ label: typeLabel(x.accountType), value: x.average, text: x.average === null ? 'No responses' : `${x.average} · ${people(x.count)}` }))} />
            <Bars title="Expectations" empty="Nobody answered this question." rows={s.expectations.map((x) => ({ label: label(EXPECTATIONS, x.value)!, value: x.count, text: String(x.count) }))} />
            <Bars title="Would recommend ChekueIT" empty="Nobody answered this question." rows={s.recommendation.map((x) => ({ label: label(RECOMMENDATION, x.value)!, value: x.count, text: String(x.count) }))} />
            <Bars title="Most mentioned improvements" description="Grouped automatically by keyword. The original comments are below." empty="No suggestions yet." rows={s.improvements.slice(0, 8).map((x) => ({ label: x.theme, value: x.count, text: people(x.count) }))} />
            <Bars title="Most requested features" description="Grouped automatically by keyword. The original comments are below." empty="No requests yet." rows={s.requests.slice(0, 8).map((x) => ({ label: x.theme, value: x.count, text: people(x.count) }))} />
            {s.trend.length > 1
              ? <Bars title="Average rating by month" max={5} empty="" rows={s.trend.slice(-12).map((x) => ({ label: month(x.month), value: x.average, text: `${x.average} · ${people(x.count)}` }))} />
              : <Card><CardHeader title="Average rating by month" /><p className="text-[13px] text-ink-muted mt-3">A trend appears after ratings in at least two months.</p></Card>}
          </div>
        </>
      )}

      {p && (
        <Card>
          <CardHeader title="Requests for feedback" description="The star rating question people see after using enough features. All time, for every account; filters don't apply." />
          {p.eligible === 0 ? <p className="text-[13px] text-ink-muted mt-3">Nobody has used enough features to be asked yet.</p> : (
            <>
              <dl className="mt-3 grid grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3 text-[13px]">
                {([
                  ['People who qualify', p.eligible], ['Times shown', p.displays], ['People who chose Not Now', p.dismissed], ['Sent feedback after being asked', `${p.submitted} of ${p.shown}`],
                  ['Conversion rate', percent(p.submitted, p.shown) === null ? `Needs ${MIN_SAMPLE} people` : `${percent(p.submitted, p.shown)}%`],
                  ['Average time to feedback', p.averageHours === null ? 'No answers yet' : p.averageHours < 48 ? `${p.averageHours} hours` : `${Math.round(p.averageHours / 24)} days`],
                ] as Array<[string, ReactNode]>).map(([k, v]) => <div key={k}><dt className="text-ink-muted">{k}</dt><dd className="text-ink font-medium tabular-nums">{v}</dd></div>)}
              </dl>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-[13px] text-start">
                  <thead className="text-ink-muted"><tr>{['Account type', 'Qualify', 'Asked', 'Sent feedback'].map((h) => <th key={h} scope="col" className="font-medium py-2 pe-4">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-line">{p.byType.map((t) => <tr key={t.accountType} className="text-ink tabular-nums"><th scope="row" className="font-normal py-2 pe-4">{typeLabel(t.accountType)}</th><td className="pe-4">{t.eligible}</td><td className="pe-4">{t.shown}</td><td>{t.submitted}</td></tr>)}</tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {results && (
        <Card>
          <CardHeader title="Was this result helpful?" description="Asked after some checks. Separate from star ratings; only the date filter applies." />
          {answered === 0 ? <p className="text-[13px] text-ink-muted mt-3">No answers yet.</p> : (
            <>
              <p className="text-sm text-ink mt-3">{results.yes} yes, {results.no} no{answered >= MIN_SAMPLE ? ` (${Math.round((results.yes / answered) * 100)}% helpful)` : ''}</p>
              {results.comments.length > 0 && <ul className="mt-2 divide-y divide-line">{results.comments.map((c, i) => <li key={i} className="py-2.5 text-[13px]"><p className="text-ink whitespace-pre-line wrap-anywhere">{c.comment}</p><p className="text-xs text-ink-faint">{c.helpful ? 'Helpful' : 'Not helpful'} · {c.type === 'qr' ? 'QR code' : c.type === 'url' ? 'Link' : 'Document'} · {when(c.createdAtIso)}</p></li>)}</ul>}
            </>
          )}
        </Card>
      )}

      {!list.data || list.error ? (stats.error ? null : <LoadState loading={list.loading} error={list.error} onRetry={list.reload} />) : list.data.feedback.length > 0 && (
        <Card>
          <CardHeader title="Responses" />
          <ul className="mt-2 divide-y divide-line">
            {list.data.feedback.map((r) => (
              <Entry key={r.id} r={r} action={can('user_feedback.manage') && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(async () => { await adminExperienceApi.setStatus(r.id, r.status === 'new' ? 'reviewed' : 'new'); list.reload(); })}>{r.status === 'new' ? 'Mark reviewed' : 'Mark new'}</Button>
              )} />
            ))}
          </ul>
          <Pager total={list.data.total} limit={list.data.limit} offset={list.data.offset} onChange={setOffset} />
        </Card>
      )}
    </div>
  );
}

function Entry({ r, action }: { r: AdminExperience; action: ReactNode }) {
  const words: Array<[string, string | null]> = [
    ['Likes most', r.favouriteFeatures], ['Could improve', r.improvementSuggestions], ['Wants next', r.requestedFeatures], ['Comments', r.additionalComments],
    ...CATEGORY_QUESTIONS[r.accountType].filter((q) => q.kind === 'text').map((q): [string, string | null] => [q.label, (r.categoryResponses[q.id] as string) ?? null]),
  ];
  const picks: Array<[string, string | null]> = [
    ['Expectations', label(EXPECTATIONS, r.expectationLevel)], ['Ease of use', label(EASE, r.easeOfUse)], ['Helpfulness', label(HELPFULNESS, r.helpfulness)], ['Recommend', label(RECOMMENDATION, r.recommendation)],
    ...CATEGORY_QUESTIONS[r.accountType].filter((q) => q.kind !== 'text').map((q): [string, string | null] => {
      const v = r.categoryResponses[q.id];
      return [q.label, v === undefined ? null : typeof v === 'number' ? `${v} of 5` : label(YES_NO, v)];
    }),
  ];
  const answered = picks.filter(([, v]) => v);
  return (
    <li className="py-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Stars value={r.overallRating} />
        <Badge>{typeLabel(r.accountType)}</Badge>
        {r.status === 'reviewed' && <Badge tone="low">Reviewed</Badge>}
        <span className="text-ink-faint wrap-anywhere">{r.email ?? 'Deleted account'} · {when(r.createdAtIso)}</span>
        <span className="ms-auto">{action}</span>
      </div>
      {words.filter(([, v]) => v).map(([k, v]) => <div key={k} className="mt-2"><p className="text-ink-muted">{k}</p><p className="text-ink whitespace-pre-line wrap-anywhere">{v}</p></div>)}
      {answered.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-ink-muted underline">{answered.length} other {answered.length === 1 ? 'answer' : 'answers'}</summary>
          <dl className="mt-1">{answered.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1"><dt className="text-ink-muted">{k}</dt><dd className="text-ink shrink-0">{v}</dd></div>)}</dl>
        </details>
      )}
    </li>
  );
}
