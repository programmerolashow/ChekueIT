/**
 * Developer dashboard details (/api/data/developer/*): request log, API
 * verifications, one webhook endpoint and alert settings. Every query is
 * limited to the caller's own rows; someone else's id answers 404.
 */
import { Hono, type Context } from 'hono';
import { db } from '../server/db.ts';
import { API_TERMS_VERSION } from '../shared/apiTerms.ts';
import { alertPrefs, DEFAULT_ALERTS, saveAlertPrefs, type AlertPrefs } from '../server/developerAlerts.ts';
import { encryptSecret, newWebhookSecret, validateWebhookUrl, WEBHOOK_EVENTS, EVENT_DESCRIPTIONS } from '../server/webhooks.ts';
import { audit, deliveryOut, optionalAuth, requireDeveloperIdentity, requireFeature, requireUser, webhookOut, type DataEnv } from './dataRoutes.ts';

export const developerData = new Hono<DataEnv>();
// Listed one by one: other /developer/* routes live in dataRoutes.ts.
for (const p of ['/checklist', '/analytics', '/requests', '/requests/*', '/verifications', '/verifications/*', '/webhooks/:id', '/webhooks/:id/roll-secret', '/deliveries/:id', '/alerts']) {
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

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: string | undefined) => (v && DAY.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v) ? v : null);

/** Key, endpoint and dates (UTC, both included) of a log view. Null for a date that does not exist. */
function logFilter(c: Context<DataEnv>) {
  const [from, to] = [c.req.query('from'), c.req.query('to')];
  if ((from && !day(from)) || (to && !day(to)) || (from && to && from > to)) return null;
  const key = c.req.query('key') || null;
  const endpoint = c.req.query('endpoint') || null;
  const where = db()`(${key}::text IS NULL OR r.key_id = ${key}) AND (${endpoint}::text IS NULL OR r.endpoint = ${endpoint})
    AND (${from || null}::text IS NULL OR r.created_at >= (${from || null}::date)::timestamp AT TIME ZONE 'UTC')
    AND (${to || null}::text IS NULL OR r.created_at < (${to || null}::date + 1)::timestamp AT TIME ZONE 'UTC')`;
  return { from: from || null, to: to || null, where };
}

/** Getting started, worked out from what really happened, never from a box someone ticked. */
developerData.get('/checklist', async (c) => {
  const uid = c.get('caller')!.uid;
  const [r] = await db()`SELECT
    EXISTS (SELECT 1 FROM developer_profiles WHERE user_id = ${uid}) AS profile,
    -- A real connection: accounts that may use the API without one do not get this tick.
    EXISTS (SELECT 1 FROM developer_verifications WHERE user_id = ${uid} AND status = 'verified') AS identity,
    EXISTS (SELECT 1 FROM api_terms_acceptances WHERE user_id = ${uid} AND version = ${API_TERMS_VERSION}) AS terms,
    EXISTS (SELECT 1 FROM api_keys WHERE owner_id = ${uid}) AS key,
    EXISTS (SELECT 1 FROM api_requests WHERE owner_id = ${uid} AND status_code BETWEEN 200 AND 299) AS request,
    EXISTS (SELECT 1 FROM webhook_deliveries WHERE owner_id = ${uid} AND status = 'succeeded') AS webhook,
    EXISTS (SELECT 1 FROM api_requests WHERE owner_id = ${uid} AND environment = 'live' AND status_code BETWEEN 200 AND 299) AS live`;
  return c.json({ steps: r });
});

const MAX_DAYS = 92;
/** Traffic, speed and errors for a period, with the same filters as the log. */
developerData.get('/analytics', async (c) => {
  const uid = c.get('caller')!.uid;
  const env = envOf(c.req.query('environment'));
  const today = new Date().toISOString().slice(0, 10);
  const to = c.req.query('to') || today;
  const from = c.req.query('from') || (day(to) ? new Date(Date.parse(to) - 29 * 86400_000).toISOString().slice(0, 10) : '');
  if (!day(from) || !day(to) || from > to) return c.json({ error: 'Choose a valid start and end date.' }, 400);
  if ((Date.parse(to) - Date.parse(from)) / 86400_000 >= MAX_DAYS) return c.json({ error: `Choose at most ${MAX_DAYS} days.` }, 400);
  const key = c.req.query('key') || null;
  const endpoint = c.req.query('endpoint') || null;
  const result = oneOf(c.req.query('result'), ['ok', 'errors', 'limited']);
  const sql = db();
  const period = sql`r.owner_id = ${uid} AND r.environment = ${env} AND r.status_code <> 102
    AND r.created_at >= (${from}::date)::timestamp AT TIME ZONE 'UTC' AND r.created_at < (${to}::date + 1)::timestamp AT TIME ZONE 'UTC'`;
  const where = sql`${period} AND (${key}::text IS NULL OR r.key_id = ${key}) AND (${endpoint}::text IS NULL OR r.endpoint = ${endpoint})
    AND (${result}::text IS NULL OR CASE ${result} WHEN 'ok' THEN r.status_code < 400 WHEN 'errors' THEN r.status_code >= 400 ELSE r.status_code = 429 END)`;
  const counts = sql`count(*)::int AS requests, count(*) FILTER (WHERE r.status_code >= 400)::int AS failed`;
  const p95 = sql`round(percentile_cont(0.95) WITHIN GROUP (ORDER BY r.duration_ms))::int AS p95`;
  const [[totals], daily, byEndpoint, byKey, errors, choices] = await Promise.all([
    sql`SELECT ${counts}, count(*) FILTER (WHERE r.status_code = 429)::int AS limited, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY r.duration_ms))::int AS p50, ${p95},
          round(percentile_cont(0.99) WITHIN GROUP (ORDER BY r.duration_ms))::int AS p99 FROM api_requests r WHERE ${where}`,
    sql`SELECT to_char(d, 'YYYY-MM-DD') AS day, COALESCE(x.requests, 0) AS requests, COALESCE(x.failed, 0) AS failed
        FROM generate_series(${from}::date::timestamp, ${to}::date::timestamp, interval '1 day') d
        LEFT JOIN (SELECT (r.created_at AT TIME ZONE 'UTC')::date AS day, ${counts} FROM api_requests r WHERE ${where} GROUP BY 1) x ON x.day = d::date ORDER BY d`,
    sql`SELECT r.endpoint, ${counts}, ${p95} FROM api_requests r WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 20`,
    sql`SELECT r.key_id AS "keyId", k.name, ${counts}, ${p95} FROM api_requests r LEFT JOIN api_keys k ON k.id = r.key_id WHERE ${where} GROUP BY 1, 2 ORDER BY 3 DESC, 1 LIMIT 20`,
    sql`SELECT COALESCE(r.error_code, 'HTTP_' || r.status_code) AS code, count(*)::int AS n FROM api_requests r WHERE ${where} AND r.status_code >= 400 GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`,
    sql`SELECT DISTINCT r.endpoint FROM api_requests r WHERE ${period} ORDER BY 1 LIMIT 50`,
  ]);
  return c.json({ from, to, totals, daily, byEndpoint, byKey, errors, endpoints: choices.map((x) => x.endpoint) });
});

developerData.get('/requests', async (c) => {
  const uid = c.get('caller')!.uid;
  const env = envOf(c.req.query('environment'));
  const result = oneOf(c.req.query('result'), ['ok', 'errors']);
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  const only = logFilter(c);
  if (!only) return c.json({ error: 'Choose a valid start and end date.' }, 400);
  const page = pageOf(c.req.query('page'));
  // One more than a page tells us whether there is another; counting a large log on every view would be slow.
  const rows = await db()`
    SELECT r.*, k.key_prefix, k.name AS key_name FROM api_requests r LEFT JOIN api_keys k ON k.id = r.key_id
    WHERE r.owner_id = ${uid} AND r.environment = ${env} AND r.status_code <> 102 AND ${only.where}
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

developerData.patch('/webhooks/:id', requireDeveloperIdentity, async (c) => {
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

/** Hours the replaced secret keeps working: events are signed with both until then. */
const OVERLAP_HOURS = 24;
/** With { overlap: true } the old secret works for another day; otherwise it stops at once. */
developerData.post('/webhooks/:id/roll-secret', requireDeveloperIdentity, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const secret = newWebhookSecret();
  const overlap = ((await c.req.json().catch(() => null)) as { overlap?: unknown } | null)?.overlap === true;
  const [row] = await db()`UPDATE webhook_endpoints SET
      previous_secret_encrypted = CASE WHEN ${overlap} THEN secret_encrypted END,
      previous_secret_expires_at = CASE WHEN ${overlap} THEN now() + make_interval(hours => ${OVERLAP_HOURS}) END,
      secret_encrypted = ${encryptSecret(secret)}, secret_prefix = ${secret.slice(0, 12)}, updated_at = now()
    WHERE id = ${id} AND owner_id = ${me.uid} RETURNING *`;
  if (!row) return c.json({ error: 'Webhook endpoint not found.' }, 404);
  await audit(me, 'WEBHOOK_SECRET_REPLACED', 'webhook', id, 
    overlap ? `Replaced the signing secret of ${String(row.url).slice(0, 200)}. The old one works for ${OVERLAP_HOURS} more hours.` : `Replaced the signing secret of ${String(row.url).slice(0, 200)}.`);
  return c.json({ endpoint: webhookOut(row), secret });
});

developerData.get('/deliveries/:id', async (c) => {
  const [d] = await db()`SELECT * FROM webhook_deliveries WHERE id = ${c.req.param('id')} AND owner_id = ${c.get('caller')!.uid}`;
  const attempts = d ? await db()`SELECT attempt, status_code AS "statusCode", error, duration_ms AS "durationMs", created_at AS "atIso" FROM webhook_attempts WHERE delivery_id = ${d.id} ORDER BY id DESC LIMIT 50` : [];
  return d ? c.json({ delivery: deliveryOut(d), payload: d.payload, attempts }) : c.json({ error: 'Delivery not found.' }, 404);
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
