/**
 * Webhooks: signing secrets (encrypted at rest), event fan-out, signed
 * delivery with exponential backoff, and automatic endpoint disablement.
 *
 * Signature header (Stripe-style, documented in /developers/docs/webhooks):
 *   ChekueIT-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 *   (a second v1 is added while a replaced secret still works)
 */
import crypto from 'node:crypto';
import { db } from './db.ts';
import { alertDeliveryFailed, alertEndpointDisabled } from './developerAlerts.ts';
import { validateUrlForSsrf } from './ssrf.ts';
import type { ApiEnvironment } from './apiPlatform.ts';

/** Events ChekueIT actually emits. */
export const WEBHOOK_EVENTS = [
  'verification.completed',
  'verification.failed',
  'verification.high_risk',
  'document.verified',
  'document.suspicious',
  'url.high_risk',
  'qr.suspicious',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number] | 'webhook.test';

export const EVENT_DESCRIPTIONS: Record<(typeof WEBHOOK_EVENTS)[number], string> = {
  'verification.completed': 'Any verification finished with a result',
  'verification.failed': 'A verification could not be completed',
  'verification.high_risk': 'A result was classified HIGH RISK (any type)',
  'document.verified': 'A document matched a verified issuer record',
  'document.suspicious': 'A document was classified SUSPICIOUS or HIGH RISK',
  'url.high_risk': 'A URL verification was classified HIGH RISK',
  'qr.suspicious': 'A QR verification was classified SUSPICIOUS or HIGH RISK',
};

/** Retry schedule after a failed attempt (attempt 1 is immediate). */
const BACKOFF_SECONDS = [60, 300, 1800, 7200, 21600, 43200];
export const MAX_ATTEMPTS = BACKOFF_SECONDS.length + 1;
const DISABLE_AFTER_CONSECUTIVE_FAILURES = 15;
const DELIVERY_TIMEOUT_MS = 10_000;

/* ------------------------------------------------------ Secret encryption */

let encKey: Buffer | null = null;
function encryptionKey(): Buffer {
  if (encKey) return encKey;
  const base = process.env.REPORT_SIGNING_SECRET?.trim();
  if (!base || base.length < 32) {
    console.error('[config] REPORT_SIGNING_SECRET must be set (32+ characters) for webhooks.');
    throw new Error('Automatic notifications are not available right now. Please try again later.');
  }
  encKey = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(base, 'utf8'), Buffer.from('chekueit'), Buffer.from('webhook-signing-secrets-v1'), 32));
  return encKey;
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64')}.${Buffer.concat([ct, cipher.getAuthTag()]).toString('base64')}`;
}

export function decryptSecret(enc: string): string {
  const [v, ivB64, dataB64] = enc.split('.');
  if (v !== 'v1') throw new Error('Unknown secret format.');
  const data = Buffer.from(dataB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString('utf8');
}

/**
 * Adds an endpoint if the plan still has room, counted and saved in one step:
 * several requests at once cannot pass the limit. Null when it is full.
 */
export async function addWebhook(
  w: { ownerId: string; orgId: string | null; environment: string; url: string; description: string | null; events: string[] },
  max: number
): Promise<{ row: Record<string, unknown>; secret: string } | null> {
  const sql = db();
  const secret = newWebhookSecret();
  const id = `whk_${crypto.randomBytes(12).toString('hex')}`;
  const [, rows] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`webhooks:${w.ownerId}`}, 0))`,
    sql`INSERT INTO webhook_endpoints (id, owner_id, org_id, environment, url, description, events, secret_encrypted, secret_prefix)
        SELECT ${id}, ${w.ownerId}, ${w.orgId}, ${w.environment}, ${w.url}, ${w.description}, ${w.events}::text[], ${encryptSecret(secret)}, ${secret.slice(0, 12)}
        WHERE (SELECT count(*) FROM webhook_endpoints WHERE owner_id = ${w.ownerId}) < ${max}
        RETURNING *`,
  ]);
  return rows![0] ? { row: rows![0], secret } : null;
}

export function newWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString('base64url')}`;
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/* -------------------------------------------------------------- Validation */

/** Endpoint URLs must be public HTTPS (no private, loopback or metadata targets). */
export async function validateWebhookUrl(raw: unknown): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (typeof raw !== 'string' || raw.length > 2048) return { ok: false, error: 'url must be an https URL (max 2048 characters).' };
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'url is not a valid URL.' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'Webhook endpoints must use https.' };
  if (u.username || u.password) return { ok: false, error: 'Webhook URLs must not contain credentials.' };
  const check = await validateUrlForSsrf(u.toString());
  if (!check.safe) return { ok: false, error: 'This URL points to a private or reserved network address.' };
  return { ok: true, url: u.toString() };
}

/* ------------------------------------------------------------------ Fan-out */

function newEventId(): string {
  return `evt_${crypto.randomBytes(12).toString('hex')}`;
}

/** Creates one pending delivery per subscribed, active endpoint. Returns delivery ids. */
export async function enqueueEvent(
  ownerId: string,
  environment: ApiEnvironment,
  event: WebhookEvent,
  data: Record<string, unknown>,
  onlyEndpointId?: string
): Promise<string[]> {
  const sql = db();
  const endpoints = onlyEndpointId
    ? await sql`SELECT id FROM webhook_endpoints WHERE id = ${onlyEndpointId} AND owner_id = ${ownerId}`
    : await sql`SELECT id FROM webhook_endpoints
                WHERE owner_id = ${ownerId} AND environment = ${environment} AND status = 'active' AND ${event} = ANY(events)`;
  const ids: string[] = [];
  for (const ep of endpoints) {
    const id = newEventId();
    const payload = { id, object: 'event', type: event, created: Math.floor(Date.now() / 1000), livemode: environment === 'live', data };
    await sql`
      INSERT INTO webhook_deliveries (id, endpoint_id, owner_id, event, payload, status, next_attempt_at)
      VALUES (${id}, ${ep.id}, ${ownerId}, ${event}, ${JSON.stringify(payload)}::jsonb, 'pending', now())`;
    ids.push(id);
  }
  return ids;
}

/* ----------------------------------------------------------------- Delivery */

export async function deliver(deliveryId: string): Promise<{ status: 'succeeded' | 'pending' | 'failed'; statusCode: number | null }> {
  const sql = db();
  const [d] = await sql`
    SELECT d.id, d.owner_id, d.event, d.payload, d.attempts, d.status, e.id AS endpoint_id, e.url, e.secret_encrypted, e.status AS endpoint_status,
           CASE WHEN e.previous_secret_expires_at > now() THEN e.previous_secret_encrypted END AS previous_secret_encrypted
    FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.id = ${deliveryId}`;
  if (!d || d.status !== 'pending') return { status: (d?.status as 'succeeded' | 'failed') ?? 'failed', statusCode: null };
  if (d.endpoint_status !== 'active') {
    await sql`UPDATE webhook_deliveries SET status = 'failed', last_error = 'Endpoint is disabled.', next_attempt_at = NULL WHERE id = ${deliveryId}`;
    return { status: 'failed', statusCode: null };
  }
  // Taken for two minutes, so the first attempt and the every-minute job never
  // send the same event at the same moment. If this Worker dies, it is due again after that.
  const taken = await sql`UPDATE webhook_deliveries SET next_attempt_at = now() + interval '2 minutes'
    WHERE id = ${deliveryId} AND status = 'pending' AND next_attempt_at <= now() RETURNING id`;
  if (!taken.length) return { status: 'pending', statusCode: null };
  const body = JSON.stringify(d.payload);
  const t = Math.floor(Date.now() / 1000);
  const started = Date.now();
  let statusCode: number | null = null;
  let error: string | null = null;
  try {
    // Re-validate at send time: DNS can change after registration.
    const check = await validateUrlForSsrf(String(d.url));
    if (!check.safe) throw new Error('Endpoint resolves to a private or reserved address.');
    // The new secret first, then the one it replaced while that still works.
    const secrets = [d.secret_encrypted, d.previous_secret_encrypted].filter(Boolean).map((s) => decryptSecret(String(s)));
    const res = await fetch(String(d.url), {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ChekueIT-Webhooks/1.0',
        'ChekueIT-Event': String((d.payload as { type?: string }).type ?? ''),
        'ChekueIT-Delivery': deliveryId,
        'ChekueIT-Signature': [`t=${t}`, ...secrets.map((s) => `v1=${signPayload(s, t, body)}`)].join(','),
      },
      body,
    });
    statusCode = res.status;
    res.body?.cancel().catch(() => {}); // only the status matters
    if (res.status < 200 || res.status >= 300) error = `Endpoint answered HTTP ${res.status}.`;
  } catch (err) {
    error = err instanceof Error ? err.message.slice(0, 300) : 'Delivery failed.';
  }
  const duration = Date.now() - started;
  const attempts = Number(d.attempts) + 1;
  const attempt = sql`INSERT INTO webhook_attempts (delivery_id, attempt, status_code, error, duration_ms) VALUES (${deliveryId}, ${attempts}, ${statusCode}, ${error}, ${duration})`;
  if (!error) {
    await sql.transaction([attempt, sql`UPDATE webhook_deliveries SET status = 'succeeded', attempts = ${attempts}, last_status_code = ${statusCode},
              last_error = NULL, last_duration_ms = ${duration}, delivered_at = now(), next_attempt_at = NULL WHERE id = ${deliveryId}`]);
    await sql`UPDATE webhook_endpoints SET consecutive_failures = 0 WHERE id = ${d.endpoint_id}`;
    return { status: 'succeeded', statusCode };
  }
  const exhausted = attempts >= MAX_ATTEMPTS;
  const next = exhausted ? null : new Date(Date.now() + BACKOFF_SECONDS[attempts - 1] * 1000).toISOString();
  await sql.transaction([attempt, sql`UPDATE webhook_deliveries SET status = ${exhausted ? 'failed' : 'pending'}, attempts = ${attempts}, last_status_code = ${statusCode},
            last_error = ${error}, last_duration_ms = ${duration}, next_attempt_at = ${next} WHERE id = ${deliveryId}`]);
  const [ep] = await sql`UPDATE webhook_endpoints SET consecutive_failures = consecutive_failures + 1 WHERE id = ${d.endpoint_id} RETURNING consecutive_failures`;
  if (Number(ep?.consecutive_failures) >= DISABLE_AFTER_CONSECUTIVE_FAILURES) {
    const off = await sql`UPDATE webhook_endpoints SET status = 'disabled', disabled_reason = 'Disabled automatically after repeated delivery failures.', updated_at = now()
              WHERE id = ${d.endpoint_id} AND status = 'active' RETURNING id`;
    if (off.length) await alertEndpointDisabled(String(d.owner_id), String(d.endpoint_id), String(d.url));
  } else if (exhausted) {
    await alertDeliveryFailed(String(d.owner_id), String(d.endpoint_id), String(d.url), String(d.event), attempts);
  }
  return { status: exhausted ? 'failed' : 'pending', statusCode };
}

/** Called by the cron trigger: attempts every due delivery (bounded per run). */
export async function processDueDeliveries(limit = 50): Promise<number> {
  const sql = db();
  const due = await sql`SELECT id FROM webhook_deliveries WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT ${limit}`;
  // Ten at a time: one slow endpoint must not hold up everyone else's events.
  for (let i = 0; i < due.length; i += 10) {
    await Promise.all(due.slice(i, i + 10).map((row) => deliver(String(row.id)).catch((err) => console.error('[webhooks] deliver failed', err))));
  }
  return due.length;
}
