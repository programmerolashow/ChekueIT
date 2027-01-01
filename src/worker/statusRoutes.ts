/**
 * Public status page data (/api/status). Built only from recorded checks
 * (service_checks, written by the cron every 15 minutes) and incidents posted
 * by administrators. No check recorded means "no data", never "operational".
 */
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import { COMPONENTS, type Health } from '../server/serviceHealth.ts';

export const statusApp = new Hono();

const RANK: Record<Health, number> = { operational: 0, not_configured: 0, degraded: 1, down: 2 };

statusApp.get('/', async (c) => {
  const sql = db();
  const [latest, daily, incidents] = await Promise.all([
    sql`SELECT DISTINCT ON (component) component, status, latency_ms, checked_at
        FROM service_checks WHERE component = ANY(${COMPONENTS.map((x) => x.id)})
        ORDER BY component, checked_at DESC`,
    sql`SELECT component, to_char(date_trunc('day', checked_at), 'YYYY-MM-DD') AS day,
               count(*)::int AS checks,
               count(*) FILTER (WHERE status IN ('operational', 'not_configured'))::int AS ok,
               count(*) FILTER (WHERE status = 'down')::int AS down
        FROM service_checks
        WHERE component = ANY(${COMPONENTS.map((x) => x.id)}) AND checked_at > now() - interval '90 days'
        GROUP BY 1, 2 ORDER BY 2`,
    sql`SELECT id, kind, title, message, impact, status, starts_at, resolved_at
        FROM status_incidents
        WHERE status = 'open' OR starts_at > now() - interval '30 days'
        ORDER BY (status = 'open') DESC, starts_at DESC LIMIT 30`,
  ]);
  const staleAfterMs = 45 * 60_000;
  const components = COMPONENTS.map((comp) => {
    const l = latest.find((r) => r.component === comp.id);
    const fresh = l && Date.now() - new Date(String(l.checked_at)).getTime() < staleAfterMs;
    const days = daily.filter((d) => d.component === comp.id);
    const checks = days.reduce((s, d) => s + Number(d.checks), 0);
    const ok = days.reduce((s, d) => s + Number(d.ok), 0);
    return {
      id: comp.id,
      name: comp.name,
      description: comp.description,
      status: (fresh ? l!.status : 'unknown') as Health | 'unknown',
      latencyMs: fresh ? (l!.latency_ms as number | null) : null,
      checkedAt: l ? new Date(String(l.checked_at)).toISOString() : null,
      uptime90d: checks ? Math.round((ok / checks) * 10000) / 100 : null,
      days: days.map((d) => ({ day: d.day, checks: Number(d.checks), ok: Number(d.ok), down: Number(d.down) })),
    };
  });
  const known = components.filter((x) => x.status !== 'unknown');
  const worst = known.reduce<Health>((w, x) => (RANK[x.status as Health] > RANK[w] ? (x.status as Health) : w), 'operational');
  const open = incidents.filter((i) => i.status === 'open' && i.kind === 'incident');
  const openIncident = open.length > 0;
  const outage = worst === 'down' || open.some((i) => i.impact === 'critical');
  c.header('Cache-Control', 'public, max-age=60');
  return c.json({
    overall: outage ? 'major_outage' : known.length === 0 && !openIncident ? 'unknown' : worst === 'degraded' || openIncident ? 'degraded' : 'operational',
    generatedAt: new Date().toISOString(),
    components,
    incidents: incidents.map((i) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      message: i.message,
      impact: i.impact,
      status: i.status,
      startsAt: new Date(String(i.starts_at)).toISOString(),
      resolvedAt: i.resolved_at ? new Date(String(i.resolved_at)).toISOString() : null,
    })),
  });
});
