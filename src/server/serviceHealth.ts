/**
 * Service health for the public /status page. Built from real checks:
 * a database round-trip, live provider probes and recent webhook delivery
 * outcomes. Stored in service_checks so history survives restarts.
 */
import { db } from './db.ts';
import { probeProviderHealth } from './providerProbe.ts';
import { getSettings } from './settings.ts';

export type Health = 'operational' | 'degraded' | 'down' | 'not_configured';

export const COMPONENTS: Array<{ id: string; name: string; description: string }> = [
  { id: 'api', name: 'API', description: 'Authentication, routing and the request log' },
  { id: 'url_verification', name: 'URL verification', description: 'Destination analysis and threat intelligence' },
  { id: 'qr_verification', name: 'QR verification', description: 'QR decoding and destination analysis' },
  { id: 'document_processing', name: 'Document processing', description: 'AI document forensics and issuer matching' },
  { id: 'webhooks', name: 'Webhook delivery', description: 'Signed event delivery to your endpoints' },
];

async function measure(): Promise<Array<{ component: string; status: Health; latency: number | null }>> {
  const sql = db();
  const t0 = Date.now();
  let dbOk = true;
  try {
    await sql`SELECT 1`;
  } catch {
    dbOk = false;
  }
  const dbLatency = Date.now() - t0;
  const settings = await getSettings();
  const providers = await probeProviderHealth(true).catch(() => []);
  const intel = providers.filter((p) => p.category === 'threat_intel' && !settings.providers_disabled.includes(p.id as never));
  const intelUp = intel.filter((p) => p.health === 'operational').length;
  const gemini = providers.find((p) => p.id === 'gemini_forensics');
  const urlStatus: Health = !dbOk
    ? 'down'
    : intelUp >= settings.intel_min_providers_for_safe
    ? 'operational'
    : intelUp > 0
    ? 'degraded'
    : 'down';
  const docStatus: Health = !dbOk ? 'down' : !gemini?.configured ? 'not_configured' : gemini.health === 'operational' ? 'operational' : gemini.health === 'degraded' ? 'degraded' : 'down';
  const [wh] = await sql`
    SELECT count(*) FILTER (WHERE status = 'succeeded')::int AS ok, count(*) FILTER (WHERE status = 'failed' OR attempts > 0 AND status = 'pending')::int AS bad
    FROM webhook_deliveries WHERE created_at > now() - interval '1 hour'`.catch(() => [{ ok: 0, bad: 0 }]);
  const total = Number(wh.ok) + Number(wh.bad);
  // Endpoint-side failures are common; only flag when most deliveries fail.
  const whStatus: Health = !dbOk ? 'down' : total >= 10 && Number(wh.bad) / total > 0.5 ? 'degraded' : 'operational';
  const out: Array<{ component: string; status: Health; latency: number | null }> = [
    { component: 'api', status: dbOk ? 'operational' : 'down', latency: dbLatency },
    { component: 'url_verification', status: urlStatus, latency: null },
    { component: 'qr_verification', status: urlStatus, latency: null },
    { component: 'document_processing', status: docStatus, latency: gemini?.latencyMs ?? null },
    { component: 'webhooks', status: whStatus, latency: null },
  ];
  for (const p of providers) {
    out.push({ component: `provider:${p.id}`, status: (p.health ?? (p.configured ? 'operational' : 'not_configured')) as Health, latency: p.latencyMs ?? null });
  }
  return out;
}

export async function recordServiceHealth(): Promise<void> {
  const rows = await measure();
  const sql = db();
  for (const r of rows) {
    await sql`INSERT INTO service_checks (component, status, latency_ms) VALUES (${r.component}, ${r.status}, ${r.latency})`;
  }
}
