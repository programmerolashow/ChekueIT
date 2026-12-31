/**
 * Developer dashboard details (/api/data/developer/*): request log, API
 * verifications, one webhook endpoint and alert settings. Every query is
 * limited to the caller's own rows; someone else's id answers 404.
 */
import { Hono } from 'hono';
import { db } from '../server/db.ts';
import { alertPrefs, DEFAULT_ALERTS, saveAlertPrefs, type AlertPrefs } from '../server/developerAlerts.ts';
import { encryptSecret, newWebhookSecret, validateWebhookUrl, WEBHOOK_EVENTS, EVENT_DESCRIPTIONS } from '../server/webhooks.ts';
import { audit, deliveryOut, optionalAuth, requireFeature, requireUser, webhookOut, type DataEnv } from './dataRoutes.ts';

export const developerData = new Hono<DataEnv>();
// Listed one by one: other /developer/* routes live in dataRoutes.ts.
for (const p of ['/requests', '/requests/*', '/verifications', '/verifications/*', '/webhooks/:id', '/webhooks/:id/roll-secret', '/deliveries/:id', '/alerts']) {
  developerData.use(p, optionalAuth, requireUser, requireFeature('developer'));
}

const PAGE = 50;
const TYPES = ['url', 'qr', 'document', 'issuer_document'];
const STATUSES = ['queued', 'processing', 'completed', 'failed'];
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const pageOf = (v: string | undefined) => Math.min(Math.max(Math.trunc(Number(v)) || 0, 0), 2000);
const envOf = (v: string | undefined) => (v === 'live' ? 'live' : 'test');
const oneOf = (v: string | undefined, all: string[]) => (v && all.includes(v) ? v : null);

const requestOut = (r: Record<string, unknown>) => ({
  id: r.id, method: r.method, endpoint: r.endpoint, statusCode: r.status_code, errorCode: r.error_code, durationMs: r.duration_ms,
  verificationId: r.verification_id, keyPrefix: r.key_prefix ?? null, keyName: r.key_name ?? null, billable: r.billable, environment: r.environment,
  createdAtIso: iso(r.created_at),
});

const verificationRow = (r: Record<string, unknown>) => ({
  id: r.id, type: r.type, status: r.status, environment: r.environment, input: r.input_summary, verdict: r.verdict ?? null, riskScore: r.risk_score ?? null,
  errorCode: r.error_code ?? null, keyPrefix: r.key_prefix ?? null, createdAtIso: iso(r.created_at), completedAtIso: iso(r.completed_at),
});

developerData.get('/requests', async (c) => {
  const uid = c.get('caller')!.uid;
  const env = envOf(c.req.query('environment'));
  const result = oneOf(c.req.query('result'), ['ok', 'errors']);
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  const page = pageOf(c.req.query('page'));
  // One more than a page tells us whether there is another; counting a large log on every view would be slow.
  const rows = await db()`
    SELECT r.*, k.key_prefix, k.name AS key_name FROM api_requests r LEFT JOIN api_keys k ON k.id = r.key_id
    WHERE r.owner_id = ${uid} AND r.environment = ${env} AND r.status_code <> 102
      AND (${result}::text IS NULL OR (${result} = 'ok') = (r.status_code < 400))
      AND (${q} = '' OR r.id = ${q} OR r.verification_id = ${q} OR lower(r.error_code) = lower(${q}) OR r.status_code::text = ${q})
    ORDER BY r.created_at DESC, r.id LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`;
  return c.json({ requests: rows.slice(0, PAGE).map(requestOut), hasMore: rows.length > PAGE });
});

developerData.get('/requests/:id', async (c) => {
  const uid = c.get('caller')!.uid;
  const [r] = await db()`SELECT r.*, k.key_prefix, k.name AS key_name FROM api_requests r LEFT JOIN api_keys k ON k.id = r.key_id WHERE r.id = ${c.req.param('id')} AND r.owner_id = ${uid}`;
  if (!r) return c.json({ error: 'Request not found.' }, 404);
  const [v] = r.verification_id
    ? await db()`SELECT id, type, status, environment, input_summary, error_code, created_at, completed_at, result->>'verdict' AS verdict, result->'risk_score' AS risk_score
        FROM api_verifications WHERE id = ${r.verification_id} AND owner_id = ${uid}`
    : [];
  return c.json({ request: requestOut(r), verification: v ? verificationRow(v) : null });
});

developerData.get('/verifications', async (c) => {
  const uid = c.get('caller')!.uid;
  const env = envOf(c.req.query('environment'));
  const type = oneOf(c.req.query('type'), TYPES);
  const status = oneOf(c.req.query('status'), STATUSES);
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  const page = pageOf(c.req.query('page'));
  const rows = await db()`
    SELECT v.id, v.type, v.status, v.environment, v.input_summary, v.error_code, v.created_at, v.completed_at,
           v.result->>'verdict' AS verdict, v.result->'risk_score' AS risk_score, k.key_prefix
    FROM api_verifications v LEFT JOIN api_keys k ON k.id = v.key_id
    WHERE v.owner_id = ${uid} AND v.environment = ${env}
      AND (${type}::text IS NULL OR v.type = ${type}) AND (${status}::text IS NULL OR v.status = ${status})
      AND (${q} = '' OR v.id = ${q} OR EXISTS (SELECT 1 FROM jsonb_each_text(v.metadata) m WHERE m.value = ${q}))
    ORDER BY v.created_at DESC, v.id LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`;
  return c.json({ verifications: rows.slice(0, PAGE).map(verificationRow), hasMore: rows.length > PAGE });
});

developerData.get('/verifications/:id', async (c) => {
  const uid = c.get('caller')!.uid;
  const id = c.req.param('id');
  const sql = db();
  const [v] = await sql`
    SELECT v.*, v.result->>'verdict' AS verdict, v.result->'risk_score' AS risk_score, k.key_prefix FROM api_verifications v LEFT JOIN api_keys k ON k.id = v.key_id
    WHERE v.id = ${id} AND v.owner_id = ${uid}`;
  if (!v) return c.json({ error: 'Verification not found.' }, 404);
  const requests = await sql`SELECT r.*, k.key_prefix, k.name AS key_name FROM api_requests r LEFT JOIN api_keys k ON k.id = r.key_id
    WHERE r.verification_id = ${id} AND r.owner_id = ${uid} ORDER BY r.created_at LIMIT 20`;
  return c.json({
    verification: { ...verificationRow(v), metadata: v.metadata ?? {}, result: v.status === 'completed' ? v.result : null, errorMessage: v.status === 'failed' ? v.error_message : null },
    requests: requests.map(requestOut),
  });
});

const deliveryColumns = (endpointId: string, uid: string, page: number) => db()`
  SELECT id, endpoint_id, event, status, attempts, last_status_code, last_error, last_duration_ms, next_attempt_at, created_at, delivered_at
  FROM webhook_deliveries WHERE endpoint_id = ${endpointId} AND owner_id = ${uid} ORDER BY created_at DESC, id LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`;

developerData.get('/webhooks/:id', async (c) => {
  const uid = c.get('caller')!.uid;
  const id = c.req.param('id');
  const [[e], deliveries] = await Promise.all([
    db()`SELECT * FROM webhook_endpoints WHERE id = ${id} AND owner_id = ${uid}`,
    deliveryColumns(id, uid, pageOf(c.req.query('page'))),
  ]);
  if (!e) return c.json({ error: 'Webhook endpoint not found.' }, 404);
  return c.json({
    endpoint: webhookOut(e),
    deliveries: deliveries.slice(0, PAGE).map(deliveryOut),
    hasMore: deliveries.length > PAGE,
    events: WEBHOOK_EVENTS.map((x) => ({ id: x, description: EVENT_DESCRIPTIONS[x] })),
  });
});

developerData.patch('/webhooks/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const [old] = await db()`SELECT url FROM webhook_endpoints WHERE id = ${id} AND owner_id = ${me.uid}`;
  if (!old) return c.json({ error: 'Webhook endpoint not found.' }, 404);
  const check = await validateWebhookUrl(b.url);
  if (check.ok === false) return c.json({ error: check.error }, 400);
  const events = Array.isArray(b.events) ? [...new Set(b.events.map(String))] : [];
  if (!events.length || events.some((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e))) return c.json({ error: 'Choose at least one event.' }, 400);
  const description = typeof b.description === 'string' ? b.description.trim().slice(0, 200) || null : null;
  const [row] = await db()`UPDATE webhook_endpoints SET url = ${check.url}, events = ${events}, description = ${description}, updated_at = now()
    WHERE id = ${id} AND owner_id = ${me.uid} RETURNING *`;
  await audit(me, 'WEBHOOK_UPDATED', 'webhook', id, `Changed webhook ${String(old.url).slice(0, 200)}${old.url === check.url ? '' : ` to ${check.url.slice(0, 200)}`}.`);
  return c.json({ endpoint: webhookOut(row) });
});

/** The old secret stops working at once: deliveries are signed with one secret only. */
developerData.post('/webhooks/:id/roll-secret', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const secret = newWebhookSecret();
  const [row] = await db()`UPDATE webhook_endpoints SET secret_encrypted = ${encryptSecret(secret)}, secret_prefix = ${secret.slice(0, 12)}, updated_at = now()
    WHERE id = ${id} AND owner_id = ${me.uid} RETURNING *`;
  if (!row) return c.json({ error: 'Webhook endpoint not found.' }, 404);
  await audit(me, 'WEBHOOK_SECRET_REPLACED', 'webhook', id, `Replaced the signing secret of ${String(row.url).slice(0, 200)}.`);
  return c.json({ endpoint: webhookOut(row), secret });
});

developerData.get('/deliveries/:id', async (c) => {
  const [d] = await db()`SELECT * FROM webhook_deliveries WHERE id = ${c.req.param('id')} AND owner_id = ${c.get('caller')!.uid}`;
  return d ? c.json({ delivery: deliveryOut(d), payload: d.payload }) : c.json({ error: 'Delivery not found.' }, 404);
});

developerData.get('/alerts', async (c) => c.json({ alerts: await alertPrefs(c.get('caller')!.uid) }));

developerData.put('/alerts', async (c) => {
  const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const keys = Object.keys(DEFAULT_ALERTS) as Array<keyof AlertPrefs>;
  if (keys.some((k) => typeof b[k] !== 'boolean')) return c.json({ error: 'Send true or false for every alert.' }, 400);
  const prefs = Object.fromEntries(keys.map((k) => [k, b[k]])) as unknown as AlertPrefs;
  await saveAlertPrefs(c.get('caller')!.uid, prefs);
  return c.json({ alerts: prefs });
});
