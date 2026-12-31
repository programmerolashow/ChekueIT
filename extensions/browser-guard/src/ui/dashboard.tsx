/** The dashboard. Every account sees its counts; the details need full protection, confirmed by the server each time. */
import { useEffect, useState } from 'react';
import type { GuardSummary } from '../../../../src/shared/browserGuard.ts';
import { Button, Card, cx, Notice } from '../../../../src/components/ui/primitives';
import { ArrowUpRight, Download } from '../../../../src/components/ui/icons';
import { api } from '../api.ts';
import { page } from '../config.ts';
import { isOn, type GuardEvent } from '../state.ts';
import { Allowance } from './Account.tsx';
import { KIND } from './Activity.tsx';
import { day, Loading, message, mount, openTab, time, useGuard, useStored, type GuardState } from './common.tsx';
import { FullProtection, Gate } from './Gate.tsx';

const DAY = 86_400_000;
const DAYS = 30;
const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

function Tile({ label, value, note }: { label: string; value: number | string; note?: string }) {
  return (
    <Card padded={false} className="space-y-1 p-4">
      <p className="text-[13px] text-ink-muted">{label}</p>
      <p className="text-3xl font-semibold text-ink">{value}</p>
      {note && <p className="text-xs text-ink-faint">{note}</p>}
    </Card>
  );
}

/** Warnings per day. One series, so no legend: the heading names it. The table below holds the same numbers. */
function Days({ events }: { events: GuardEvent[] }) {
  const [on, setOn] = useState<number | null>(null);
  const today = dayOf(Date.now());
  const days = Array.from({ length: DAYS }, (_, i) => {
    const at = dayOf(today - (DAYS - 1 - i) * DAY + DAY / 2); // the middle of the day, so a clock change does not skip one
    return { at, n: events.filter((e) => dayOf(e.at) === at).length };
  });
  const top = Math.max(2, ...days.map((d) => d.n));
  const seen = on === null ? null : days[on]!;
  return (
    <Card padded={false} className="space-y-3 p-5">
      <div className="flex min-h-10 items-start justify-between gap-3">
        <div><h2 className="text-[15px] font-semibold text-ink">Warnings per day</h2><p className="text-[13px] text-ink-muted">In this browser, last 30 days</p></div>
        <p role="status" className="text-end text-[13px] text-ink">{seen ? <><strong className="text-[15px] font-semibold">{seen.n}</strong>{` on ${day(seen.at)}`}</> : ''}</p>
      </div>
      <div className="flex gap-2">
        <div className="flex h-40 flex-col justify-between text-end text-xs tabular-nums text-ink-faint" aria-hidden="true"><span>{top}</span><span>0</span></div>
        <div className="flex h-40 flex-1 items-stretch gap-0.5 border-b border-t border-line" onMouseLeave={() => setOn(null)}>
          {days.map((d, i) => (
            <button key={d.at} type="button" aria-label={`${day(d.at)}: ${d.n}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} className={cx('flex min-w-0 flex-1 items-end justify-center', on === i && 'bg-sunken')}>
              <span className="w-full max-w-5 rounded-t-[4px] bg-brand" style={{ height: `${(d.n / top) * 100}%` }} />
            </button>
          ))}
        </div>
      </div>
      <div className="flex justify-between ps-5 text-xs text-ink-faint"><span>{day(days[0]!.at)}</span><span>Today</span></div>
      <details className="text-[13px] text-ink-muted">
        <summary className="cursor-pointer py-1">Show as a table</summary>
        <table className="mt-1 w-full text-start">
          <thead><tr><th className="py-1 text-start font-medium">Day</th><th className="py-1 text-end font-medium">Warnings</th></tr></thead>
          <tbody>{days.filter((d) => d.n).reverse().map((d) => <tr key={d.at} className="border-t border-line text-ink"><td className="py-1">{day(d.at)}</td><td className="py-1 text-end tabular-nums">{d.n}</td></tr>)}</tbody>
        </table>
        {!days.some((d) => d.n) && <p>No warnings on any day.</p>}
      </details>
    </Card>
  );
}

/** Text that a spreadsheet would run as a formula is made plain. */
export const csv = (rows: string[][]) => rows.map((r) => r.map((v) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
function save(events: GuardEvent[]) {
  const text = csv([['When', 'Website', 'What happened', 'Why'], ...events.map((e) => [new Date(e.at).toISOString(), e.host, KIND[e.kind].label, e.reason])]);
  const url = URL.createObjectURL(new Blob([`\uFEFF${text}`], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: 'chekueit-warnings.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Details({ events }: { events: GuardEvent[] }) {
  const [summary, setSummary] = useState<GuardSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api<{ summary: GuardSummary }>('/summary').then((r) => setSummary(r.summary), (e) => setError(message(e))), []);
  if (error) return <Notice tone="elevated">{error}</Notice>;
  if (!summary) return <Loading text="Loading the details…" />;
  const warnings = events.filter((e) => e.kind !== 'opened_anyway' && e.kind !== 'download_kept'); // what the person decided is not a warning
  const hosts = Object.entries(warnings.reduce<Record<string, number>>((m, e) => ({ ...m, [e.host]: (m[e.host] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return (
    <>
      <Days events={warnings} />
      <div className="grid gap-4 md:grid-cols-2">
        <Card padded={false} className="space-y-2 p-5">
          <h2 className="text-[15px] font-semibold text-ink">Websites with the most warnings</h2>
          {hosts.length ? <ul className="divide-y divide-line">{hosts.map(([h, n]) => <li key={h} className="flex justify-between gap-3 py-2 text-sm text-ink"><span className="min-w-0 break-all">{h}</span><span className="tabular-nums">{n}</span></li>)}</ul> : <p className="text-[13px] text-ink-muted">None in the last 30 days.</p>}
        </Card>
        <Card padded={false} className="space-y-2 p-5">
          <h2 className="text-[15px] font-semibold text-ink">Your checks</h2>
          <p className="text-[13px] text-ink-muted">{`On your account, last ${summary.days} days`}</p>
          <dl className="divide-y divide-line text-sm text-ink">
            {([['Links', summary.byType.url], ['QR codes', summary.byType.qr], ['Documents', summary.byType.document], ['Found high risk', summary.risky], ['Could not tell', summary.unsure]] as Array<[string, number | undefined]>).map(([k, n]) => <div key={k} className="flex justify-between gap-3 py-2"><dt>{k}</dt><dd className="tabular-nums">{n ?? 0}</dd></div>)}
          </dl>
        </Card>
      </div>
      <Card padded={false} className="space-y-2 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-[15px] font-semibold text-ink">Everything that happened</h2><Button size="sm" icon={Download} disabled={!events.length} onClick={() => save(events)}>Save as a spreadsheet</Button></div>
        {events.length ? (
          <ul className="divide-y divide-line">{events.slice(0, 100).map((e, i) => <li key={`${e.at}${i}`} className="grid gap-1 py-2.5 text-sm sm:grid-cols-[10rem_1fr]"><span className="text-xs text-ink-faint">{time(e.at)}</span><span className="min-w-0"><span className="block break-all text-ink">{e.host}</span><span className="block text-[13px] leading-5 text-ink-muted wrap-anywhere">{`${KIND[e.kind].label}. ${e.reason}`}</span></span></li>)}</ul>
        ) : <p className="text-[13px] text-ink-muted">No warnings yet.</p>}
      </Card>
    </>
  );
}

function Inside({ guard }: { guard: GuardState }) {
  const events = (useStored<GuardEvent[]>('local', 'events') ?? []).filter((e) => e.at > Date.now() - DAYS * DAY);
  const n = (...k: Array<GuardEvent['kind']>) => events.filter((e) => k.includes(e.kind)).length;
  const s = guard.settings;
  const full = guard.access === 'active';
  const parts: Array<[string, boolean]> = [['Confirmed scams stopped', isOn(guard.access)], ['Automatic website checks', full && s.siteChecks], ['Pages read for warning signs', full && s.pageChecks], ['Link warnings', full && s.linkHover], ['Download checks', full && s.downloadChecks]];
  return (
    <main className="mx-auto max-w-4xl space-y-4 p-5">
      <header className="flex flex-wrap items-center justify-between gap-3 py-2">
        <div className="flex items-center gap-3"><img src="icons/icon-48.png" alt="" className="size-9" /><h1 className="text-xl font-semibold text-ink">Browser Guard dashboard</h1></div>
        <Button size="sm" iconRight={ArrowUpRight} onClick={() => openTab(page('history'))}>Open full history</Button>
      </header>
      <div className="grid gap-4 sm:grid-cols-3">
        <Tile label="Stopped" value={n('stopped', 'download_stopped')} note="Websites and downloads, 30 days" />
        <Tile label="Warned" value={n('warned', 'paused', 'download_held')} note="30 days" />
        <Tile label="Opened or kept anyway" value={n('opened_anyway', 'download_kept')} note="30 days" />
      </div>
      <Card padded={false} className="space-y-1 p-5">
        <h2 className="text-[15px] font-semibold text-ink">What is on</h2>
        <ul className="divide-y divide-line">{parts.map(([k, on]) => <li key={k} className="flex justify-between gap-3 py-2 text-sm text-ink"><span>{k}</span><span className={on ? 'text-risk-low-ink' : 'text-ink-muted'}>{on ? 'On' : 'Off'}</span></li>)}</ul>
        <p className="text-xs text-ink-faint">Change these in the Settings section beside the page.</p>
      </Card>
      {full ? <Details events={events} /> : <FullProtection guard={guard} />}
      <Allowance usage={guard.snapshot?.data.usage ?? null} automatic={full} />
      <p className="px-1 text-xs text-ink-faint">Warnings are kept in this browser only, up to 300 of them.</p>
    </main>
  );
}
function Dashboard() {
  const guard = useGuard();
  return <Gate guard={guard}><Inside guard={guard} /></Gate>;
}
mount(<Dashboard />);
