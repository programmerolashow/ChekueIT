/** Public status page: component health from recorded checks, plus incidents. */
import { useEffect, useState } from 'react';
import { relativeTime } from '../lib/clipboard';
import { Badge, cx, Skeleton, type Tone } from '../components/ui/primitives';

type CompStatus = 'operational' | 'degraded' | 'down' | 'not_configured' | 'unknown';

interface StatusData {
  overall: 'operational' | 'degraded' | 'major_outage' | 'unknown';
  generatedAt: string;
  components: Array<{
    id: string;
    name: string;
    description: string;
    status: CompStatus;
    latencyMs: number | null;
    checkedAt: string | null;
    uptime90d: number | null;
    days: Array<{ day: string; checks: number; ok: number; down: number }>;
  }>;
  incidents: Array<{
    id: string;
    kind: 'incident' | 'maintenance' | 'announcement';
    title: string;
    message: string;
    impact: string;
    status: 'open' | 'resolved';
    startsAt: string;
    resolvedAt: string | null;
  }>;
}

const STATUS: Record<CompStatus, { label: string; tone: Tone }> = {
  operational: { label: 'Operational', tone: 'low' },
  degraded: { label: 'Degraded', tone: 'elevated' },
  down: { label: 'Outage', tone: 'critical' },
  not_configured: { label: 'Not configured', tone: 'neutral' },
  unknown: { label: 'No recent data', tone: 'neutral' },
};

const OVERALL: Record<StatusData['overall'], { text: string; cls: string }> = {
  operational: { text: 'All systems operational', cls: 'bg-risk-low-soft text-risk-low-ink' },
  degraded: { text: 'Some systems are degraded', cls: 'bg-risk-elevated-soft text-risk-elevated-ink' },
  major_outage: { text: 'Major outage', cls: 'bg-risk-critical-soft text-risk-critical-ink' },
  unknown: { text: 'No health checks recorded yet', cls: 'bg-sunken text-ink-muted' },
};

/** Last 90 UTC days, oldest first. */
function last90(): string[] {
  const out: string[] = [];
  const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  for (let i = 89; i >= 0; i--) out.push(new Date(today - i * 86400_000).toISOString().slice(0, 10));
  return out;
}

function UptimeBars({ days }: { days: StatusData['components'][number]['days'] }) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  return (
    <div className="flex gap-[2px] h-8 mt-3" aria-hidden="true">
      {last90().map((day) => {
        const d = byDay.get(day);
        const cls = !d ? 'bg-sunken' : d.down > 0 && d.down / d.checks > 0.1 ? 'bg-risk-critical' : d.ok < d.checks ? 'bg-risk-elevated' : 'bg-risk-low';
        const label = d ? `${day}: ${Math.round((d.ok / d.checks) * 100)}% of ${d.checks} checks healthy` : `${day}: no data`;
        return <div key={day} title={label} className={cx('flex-1 rounded-[2px]', cls)} />;
      })}
    </div>
  );
}

export function StatusPage() {
  const [data, setData] = useState<StatusData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      fetch('/api/status')
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((d: StatusData) => live && (setData(d), setError(null)))
        .catch(() => live && setError('The status service could not be reached.'));
    load();
    const t = window.setInterval(load, 60_000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, []);

  const open = data?.incidents.filter((i) => i.status === 'open') ?? [];
  const past = data?.incidents.filter((i) => i.status === 'resolved') ?? [];

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <h1 className="text-[28px] font-semibold text-ink">ChekueIT status</h1>
      <p className="text-[14px] text-ink-muted mt-1">Automated checks every 15 minutes. Updated {data ? relativeTime(data.generatedAt).toLowerCase() : '…'}.</p>

      {error && <div className="mt-6 px-4 py-3 rounded-2xl bg-risk-critical-soft text-risk-critical-ink text-[14px]">{error}</div>}
      {!data && !error && <Skeleton className="h-16 rounded-2xl mt-6" />}
      {data && <div className={cx('mt-6 px-5 py-4 rounded-2xl text-[15px] font-medium', OVERALL[data.overall].cls)}>{OVERALL[data.overall].text}</div>}

      {open.map((i) => (
        <div key={i.id} className="mt-4 border border-line rounded-2xl p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={i.kind === 'incident' ? 'critical' : i.kind === 'maintenance' ? 'elevated' : 'brand'}>
              {i.kind === 'incident' ? 'Incident' : i.kind === 'maintenance' ? 'Maintenance' : 'Announcement'}
            </Badge>
            <h2 className="text-[15px] font-semibold text-ink">{i.title}</h2>
          </div>
          <p className="text-[14px] text-ink-muted mt-2 whitespace-pre-line">{i.message}</p>
          <p className="text-xs text-ink-faint mt-2">{new Date(i.startsAt).getTime() > Date.now() ? <>Starts {new Date(i.startsAt).toLocaleString()}</> : <>Since {new Date(i.startsAt).toLocaleString()}</>}</p>
        </div>
      ))}

      <section className="mt-8 border border-line rounded-2xl divide-y divide-line">
        {data?.components.map((c) => (
          <div key={c.id} className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold text-ink">{c.name}</h2>
                <p className="text-[13px] text-ink-muted">{c.description}</p>
              </div>
              <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
            </div>
            <UptimeBars days={c.days} />
            <div className="flex justify-between text-[11px] text-ink-faint mt-1.5">
              <span>90 days ago</span>
              <span>{c.uptime90d !== null ? `${c.uptime90d}% of checks healthy` : 'No checks recorded'}</span>
              <span>Today</span>
            </div>
          </div>
        ))}
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-semibold text-ink mb-3">Past 30 days</h2>
        {past.length === 0 ? (
          <p className="text-[14px] text-ink-muted">No incidents reported.</p>
        ) : (
          <ul className="space-y-4">
            {past.map((i) => (
              <li key={i.id} className="border-s-2 border-line ps-4">
                <div className="text-[14px] font-medium text-ink">{i.title}</div>
                <p className="text-[13px] text-ink-muted mt-0.5 whitespace-pre-line">{i.message}</p>
                <p className="text-xs text-ink-faint mt-1">
                  {new Date(i.startsAt).toLocaleString()} – {i.resolvedAt ? new Date(i.resolvedAt).toLocaleString() : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
