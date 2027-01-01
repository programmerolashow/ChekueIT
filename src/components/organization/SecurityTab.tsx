/** Security overview: what the team checked, what was risky, and who changed what. Every figure is a count of stored rows. */
import { useState } from 'react';
import { numberLocale } from '../../i18n';
import { downloadBlob, orgApi, type Org, type OrgSecurity } from '../../lib/orgApi';
import { span } from '../../lib/planText';
import { toCsv } from '../../shared/csv';
import { Download } from '../ui/icons';
import { Badge, Button, Card, CardHeader, cx, Field, SegmentedControl } from '../ui/primitives';
import { DateInput } from '../ui/dropdown';
import { ActivityList, LoadGate, dayTime, useLoad } from './shared';

const lagosDay = (daysAgo: number) => new Date(Date.now() + 3_600_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);
const num = (n: number) => n.toLocaleString(numberLocale());
const TYPE_TEXT = { url: 'Links', qr: 'QR codes', document: 'Documents' } as const;
const OUTCOMES = [['dangerous', 'Dangerous'], ['suspicious', 'Suspicious'], ['safe', 'No threat found'], ['noAnswer', 'No clear answer'], ['failed', 'Failed'], ['waiting', 'Waiting']] as const;

function reportCsv(d: OrgSecurity, name: string): string {
  const rows: Array<Array<string | number>> = [['ChekueIT security overview', name], ['From', d.from], ['To', d.to], []];
  rows.push(['Checks', ...OUTCOMES.map(([, l]) => l)]);
  for (const k of ['url', 'qr', 'document'] as const) rows.push([TYPE_TEXT[k], ...OUTCOMES.map(([o]) => d.checks[k][o])]);
  rows.push([], ['Checks of your own documents', 'Confirmed', 'Unclear', 'Problem'], ['', d.ownDocuments.confirmed, d.ownDocuments.unclear, d.ownDocuments.problem]);
  rows.push([], ['Day', 'Checks', 'Risky'], ...d.days.map((x) => [x.day, x.checks, x.risky]));
  rows.push([], ['Risky checks (latest 20)', 'Kind', 'Result', 'Checked by', 'When'], ...d.flagged.map((f) => [f.title, TYPE_TEXT[f.type], f.outcome === 'dangerous' ? 'Dangerous' : 'Suspicious', f.checkedBy ?? '', f.createdAtIso]));
  rows.push([], ['Security changes (latest 20)', 'By', 'When'], ...d.events.map((e) => [e.details, e.actorEmail, e.createdAtIso]));
  rows.push([], ['Member', 'Checks', 'Changes'], ...d.team.map((m) => [m.email, m.checks, m.changes]));
  return toCsv(rows.map((r) => r.map(String)));
}

function Days({ days }: { days: OrgSecurity['days'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.checks));
  const shown = hover === null ? null : days[hover];
  return (
    <Card>
      <CardHeader title="Checks per day" description="The orange part was dangerous or suspicious." action={shown && <span className="text-[13px] text-ink-muted tabular-nums">{`${shown.day}: ${num(shown.checks)} checks, ${num(shown.risky)} risky`}</span>} />
      <div className="mt-4 h-32 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)} aria-hidden="true">
        {days.map((d, i) => (
          <div key={d.day} className="flex-1 h-full flex flex-col justify-end" onMouseEnter={() => setHover(i)}>
            <div className={cx('w-full rounded-t-[4px]', hover === i ? 'bg-brand-hover' : 'bg-brand')} style={{ height: d.checks ? `${((d.checks - d.risky) / max) * 100}%` : '2px' }} />
            <div className="w-full bg-risk-high" style={{ height: `${(d.risky / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-ink-faint mt-2" aria-hidden="true"><span>{days[0]?.day}</span><span>{days.at(-1)?.day}</span></div>
      <table className="sr-only">
        <caption>Checks per day</caption>
        <thead><tr><th>Day</th><th>Checks</th><th>Risky</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{d.day}</td><td>{d.checks}</td><td>{d.risky}</td></tr>)}</tbody>
      </table>
    </Card>
  );
}

export function SecurityTab({ org }: { org: Org }) {
  const [range, setRange] = useState({ from: lagosDay(29), to: lagosDay(0) });
  const { data, error, loading, reload } = useLoad(() => orgApi.security(org.id, range.from, range.to), [org.id, range]);
  const preset = [7, 30, 90].find((n) => range.to === lagosDay(0) && range.from === lagosDay(n - 1));
  const total = data ? (['url', 'qr', 'document'] as const).map((k) => ({ kind: k, all: Object.values(data.checks[k]).reduce((a, b) => a + b, 0), ...data.checks[k] })) : [];
  const sum = (k: 'all' | (typeof OUTCOMES)[number][0]) => total.reduce((n, t) => n + t[k], 0);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Security overview"
          description="Counts links your team checked in batches, and checks members share with the team. Members who do not share are not included."
          action={data && <Button size="sm" icon={Download} onClick={() => downloadBlob(new Blob([reportCsv(data, org.displayName || org.name)], { type: 'text/csv;charset=utf-8' }), `security-${data.from}-${data.to}.csv`)}>Download report</Button>}
        />
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <SegmentedControl label="Period" value={String(preset ?? '')} onChange={(v) => setRange({ from: lagosDay(Number(v) - 1), to: lagosDay(0) })} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
          <Field label="From" htmlFor="sec-from"><DateInput id="sec-from" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="To" htmlFor="sec-to"><DateInput id="sec-to" value={range.to} min={range.from} max={lagosDay(0)} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /></Field>
        </div>
      </Card>
      {!data || error ? <LoadGate error={error} onRetry={reload} /> : (
        <div className={cx('space-y-4', loading && 'opacity-60')}>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {([['Checks', sum('all')], ['Dangerous', sum('dangerous')], ['Suspicious', sum('suspicious')], ['No clear answer', sum('noAnswer') + sum('failed') + sum('waiting')]] as const).map(([k, v]) => (
              <Card key={k} className="min-w-0"><dt className="text-[13px] text-ink-muted">{k}</dt><dd className="text-2xl font-semibold text-ink mt-1 tabular-nums">{num(v)}</dd></Card>
            ))}
          </dl>
          <Days days={data.days} />
          <div className="grid gap-4 lg:grid-cols-2 items-start">
            <Card>
              <CardHeader title="By kind" />
              <ul className="mt-3 divide-y divide-line text-[13px]">
                {total.map((t) => (
                  <li key={t.kind} className="py-2.5">
                    <p className="flex justify-between gap-3 font-medium text-ink"><span>{TYPE_TEXT[t.kind]}</span><span className="tabular-nums">{num(t.all)}</span></p>
                    <p className="mt-1 flex flex-wrap gap-x-3 text-ink-muted">{OUTCOMES.filter(([o]) => t[o] > 0).map(([o, l]) => <span key={o}>{l}: <span className="tabular-nums">{num(t[o])}</span></span>)}</p>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Checks of your own documents" description="By anyone, in this period." />
              <dl className="mt-3 divide-y divide-line text-[13px]">
                {([['Confirmed', data.ownDocuments.confirmed], ['Not clear', data.ownDocuments.unclear], ['Revoked, altered or not yours', data.ownDocuments.problem]] as const).map(([k, v]) => (
                  <div key={k} className="py-2.5 flex justify-between gap-3"><dt className="text-ink-muted">{k}</dt><dd className="font-medium text-ink tabular-nums">{num(v)}</dd></div>
                ))}
              </dl>
            </Card>
            <Card>
              <CardHeader title="Risky checks" description="The latest 20." />
              {data.flagged.length === 0 ? <p className="mt-3 text-sm text-ink-muted">None in this period.</p> : (
                <ul className="mt-3 divide-y divide-line text-[13px]">
                  {data.flagged.map((f, i) => (
                    <li key={i} className="py-2.5">
                      <p className="flex justify-between gap-3"><span className="min-w-0 text-ink wrap-anywhere">{f.title}</span><Badge tone={f.outcome === 'dangerous' ? 'critical' : 'elevated'}>{f.outcome === 'dangerous' ? 'Dangerous' : 'Suspicious'}</Badge></p>
                      <p className="text-xs text-ink-faint mt-0.5 wrap-anywhere">{f.checkedBy} · {dayTime(f.createdAtIso)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <CardHeader title="Security changes" description={data.activityDays ? `Access, keys and what the public sees. Your plan shows the last ${span(data.activityDays)}.` : 'Access, keys and what the public sees. The latest 20.'} />
              {data.events.length === 0 ? <p className="mt-3 text-sm text-ink-muted">None in this period.</p> : <ActivityList items={data.events} />}
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader title="Team" />
              <ul className="mt-3 divide-y divide-line text-[13px]">
                {data.team.map((m) => (
                  <li key={m.email} className="py-2.5 flex flex-wrap justify-between gap-x-3"><span className="text-ink wrap-anywhere">{m.email}</span><span className="text-ink-muted tabular-nums">{`${num(m.checks)} checks · ${num(m.changes)} changes`}</span></li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
