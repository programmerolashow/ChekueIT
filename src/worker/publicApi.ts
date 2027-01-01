/**
 * ChekueIT public API, version 1 (mounted at /api/v1).
 *
 * Independent of the web app's session auth: every call authenticates with an
 * API key (Authorization: Bearer chk_test_… / chk_live_…). Each request is
 * logged to api_requests, which is the only source for usage, quotas, rate
 * limits and analytics. Responses use one envelope:
 *   { success: true,  data, meta: { request_id, timestamp, environment } }
 *   { success: false, error: { code, message, details? }, meta }
 */
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import {
  API_SCOPES,
  ApiError,
  claimIdempotency,
  claimQuota,
  claimRate,
  newRequestId,
  newVerificationId,
  parseApiKey,
  planFor,
  releaseIdempotency,
  resolveApiKey,
  sha256Hex,
  storeIdempotency,
  type ApiEnvironment,
  type ApiErrorCode,
  type ApiScope,
  type ResolvedKey,
} from '../server/apiPlatform.ts';
import { documentResult, issuerCodeResult, urlResult, type PublicResult } from '../server/apiResults.ts';
import { db } from '../server/db.ts';
import { alertQuota } from '../server/developerAlerts.ts';
import { analyzeDocument } from '../server/documentAnalyzer.ts';
import { checkSignedCode, isSignedQrPayload, recordDocumentCheck } from '../server/issuer/engine.ts';
import { lookupAuthoritativeHash, sniffDocumentType, type DocumentMime, pdfPageCount } from '../server/documentPipeline.ts';
import { QrDecodeError, decodeQrImage } from '../server/qrDecode.ts';
import { signReport } from '../server/reportIntegrity.ts';
import { API_VERSION_DATE, openApiSpec } from '../shared/openapi.ts';
import { getSettings } from '../server/settings.ts';
import { lagosDay, usageWindow } from '../server/usage.ts';
import { analyzeUrl } from '../server/urlAnalyzer.ts';
import {
  WEBHOOK_EVENTS,
  deliver,
  encryptSecret,
  enqueueEvent,
  newWebhookSecret,
  validateWebhookUrl,
  type WebhookEvent,
} from '../server/webhooks.ts';

type V1Env = {
  Bindings: { WRONG_KEY_LIMITER?: RateLimit };
  Variables: {
    requestId: string;
    startedAt: number;
    apiKey?: ResolvedKey;
    billable?: boolean;
    verificationId?: string;
    errorCode?: string;
  };
};

export const API_VERSION = API_VERSION_DATE;
const JOB_TIMEOUT_MINUTES = 5;
/** Documents take longer once they have started… */
const DOCUMENT_TIMEOUT_MINUTES = 15;
/** …and may wait this long for their turn when many arrive at once. */
const DOCUMENT_WAIT_MINUTES = 60;

export const v1 = new Hono<V1Env>();

/* --------------------------------------------------------------- Helpers */

function meta(c: Context<V1Env>) {
  return { request_id: c.get('requestId'), timestamp: new Date().toISOString(), environment: c.get('apiKey')?.environment ?? null };
}

function ok(c: Context<V1Env>, data: unknown, status: 200 | 201 | 202 = 200) {
  return c.json({ success: true, data, meta: meta(c) }, status);
}

function fail(c: Context<V1Env>, err: ApiError) {
  c.set('errorCode', err.code);
  return c.json(
    { success: false, error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) }, meta: meta(c) },
    err.status as 400
  );
}

function iso(v: unknown): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}

function clientIp(c: Context): string | null {
  return c.req.header('cf-connecting-ip') ?? null;
}

/** waitUntil when running on Workers; plain fire-and-forget elsewhere (tests). */
function background(c: Context, p: Promise<unknown>) {
  const safe = p.catch((err) => console.error('[v1] background task failed:', err));
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    void safe;
  }
}

/* ------------------------------------------------------ Request lifecycle */

const endpointOf = (c: Context<V1Env>) => (c.req.routePath && c.req.routePath !== '/*' ? c.req.routePath : c.req.path).replace(/^\/api/, '').slice(0, 120);

v1.use('*', async (c, next) => {
  c.set('requestId', newRequestId());
  c.set('startedAt', Date.now());
  await next();
  c.header('X-Request-Id', c.get('requestId'));
  c.header('ChekueIT-Version', API_VERSION);
  const key = c.get('apiKey');
  // Requests without a resolvable key are not attributed to anyone.
  const sql = db();
  const path = endpointOf(c);
  background(
    c,
    sql`INSERT INTO api_requests (id, key_id, owner_id, org_id, environment, method, endpoint, status_code, error_code, duration_ms, billable, verification_id, ip)
        VALUES (${c.get('requestId')}, ${key?.id ?? null}, ${key?.ownerId ?? null}, ${key?.orgId ?? null}, ${key?.environment ?? null},
                ${c.req.method}, ${path}, ${c.res.status}, ${c.get('errorCode') ?? null},
                ${Date.now() - c.get('startedAt')}, ${c.get('billable') === true && c.res.status < 300}
                  AND NOT EXISTS (SELECT 1 FROM api_verifications WHERE id = ${c.get('verificationId') ?? null} AND status = 'failed'),
                ${c.get('verificationId') ?? null}, ${clientIp(c)})
        ON CONFLICT (id) DO UPDATE SET endpoint = EXCLUDED.endpoint, status_code = EXCLUDED.status_code, error_code = EXCLUDED.error_code,
          duration_ms = EXCLUDED.duration_ms, billable = EXCLUDED.billable, verification_id = EXCLUDED.verification_id, ip = EXCLUDED.ip`
  );
  if (key) {
    background(c, sql`UPDATE api_keys SET usage_count = usage_count + 1, last_used_at = now() WHERE id = ${key.id}`);
  }
});

// Hono routes thrown errors here (not through middleware try/catch).
v1.onError((err, c) => {
  if (err instanceof ApiError) return fail(c, err);
  console.error('[v1] unhandled error:', err);
  return fail(c, new ApiError('INTERNAL_SERVER_ERROR', 'Something went wrong on our side. Retry later; if it persists, contact support with the request_id.'));
});

/* -------------------------------------------------------------- Public */

v1.get('/', (c) =>
  ok(c, {
    name: 'ChekueIT API',
    version: 'v1',
    api_version: API_VERSION,
    documentation: '/developers/docs',
    openapi: '/api/v1/openapi.json',
    status: '/status',
  })
);

// The spec is the contract; served as-is (not wrapped in the envelope).
v1.get('/openapi.json', (c) => {
  c.header('Cache-Control', 'public, max-age=300');
  c.header('Access-Control-Allow-Origin', '*');
  return c.json(openApiSpec);
});

/* ------------------------------------------------------------------ Auth */

const authenticate: MiddlewareHandler<V1Env> = async (c, next) => {
  if (c.get('apiKey')) return next(); // some paths match two patterns: check and count once
  const authz = c.req.header('authorization') ?? '';
  const raw = authz.startsWith('Bearer ') ? authz.slice(7) : c.req.header('x-api-key');
  const secret = parseApiKey(raw);
  const resolved = secret ? await resolveApiKey(secret) : null;
  if (!resolved || ('problem' in resolved && resolved.problem === 'INVALID_API_KEY')) {
    const tries = await c.env?.WRONG_KEY_LIMITER?.limit({ key: clientIp(c) ?? 'unknown' });
    if (tries && !tries.success) {
      c.header('Retry-After', '60');
      throw new ApiError('RATE_LIMIT_EXCEEDED', 'Too many requests with a wrong API key from this address. Wait a minute and check the key.');
    }
  }
  if (!resolved) throw new ApiError('INVALID_API_KEY', 'Provide a valid API key: Authorization: Bearer chk_test_… or chk_live_…');
  if ('problem' in resolved) {
    const messages: Record<string, string> = {
      INVALID_API_KEY: 'This API key is not valid.',
      API_KEY_REVOKED: 'This API key has been revoked. Create a new key in the developer dashboard.',
      API_KEY_EXPIRED: 'This API key has expired. Create or rotate a key in the developer dashboard.',
      ACCOUNT_SUSPENDED: 'The account that owns this key is suspended.',
      API_ACCESS_SUSPENDED: 'API access is off for this account. Turn on developer tools in Settings, or contact support if an administrator suspended it.',
    };
    throw new ApiError(resolved.problem, messages[resolved.problem]);
  }
  c.set('apiKey', resolved.key);
  // Every accepted request counts toward the monthly quota. Submitting a verification
  // marks itself (submit()), so a repeated idempotent request is not counted twice.
  if (!(c.req.method === 'POST' && /\/v1\/verify(\/|$)/.test(c.req.path))) c.set('billable', true);

  // Per-key rate limit from the plan (counts every request in the last 60 s).
  const plan = await planFor(resolved.key.ownerId);
  const { id: keyId, ownerId, orgId, environment } = resolved.key;
  const { allowed, before: recent } = await claimRate({ id: c.get('requestId'), keyId, ownerId, orgId, environment, method: c.req.method, endpoint: endpointOf(c) }, plan.ratePerMinute);
  const resetAt = Math.ceil(Date.now() / 1000) + 60;
  c.header('X-RateLimit-Limit', String(plan.ratePerMinute));
  c.header('X-RateLimit-Remaining', String(Math.max(0, plan.ratePerMinute - recent - 1)));
  c.header('X-RateLimit-Reset', String(resetAt));
  if (!allowed) {
    c.header('Retry-After', '60');
    throw new ApiError('RATE_LIMIT_EXCEEDED', `Rate limit of ${plan.ratePerMinute} requests per minute exceeded for this key.`, { limit: plan.ratePerMinute, reset: resetAt });
  }
  await next();
};

function scope(required: ApiScope): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    if (!c.get('apiKey')!.scopes.includes(required)) {
      throw new ApiError('INSUFFICIENT_PERMISSIONS', `This API key lacks the "${required}" scope.`, { required_scope: required });
    }
    await next();
  };
}

/** Maintenance + monthly quota, checked before any verification work is accepted. */
const acceptVerification: MiddlewareHandler<V1Env> = async (c, next) => {
  const settings = await getSettings();
  if (settings.maintenance_mode.enabled) throw new ApiError('SERVICE_MAINTENANCE', settings.maintenance_mode.message);
  const key = c.get('apiKey')!;
  if (key.orgClosed) throw new ApiError('ACCOUNT_SUSPENDED', 'The organisation this key belongs to is suspended. Earlier results can still be read.');
  const plan = await planFor(key.ownerId);
  const quota = key.environment === 'live' ? plan.liveMonthlyQuota : plan.testMonthlyQuota;
  const [claim, period] = await Promise.all([claimQuota(c.get('requestId'), key.ownerId, key.environment, quota), usageWindow(key.ownerId)]);
  const used = claim.allowed ? claim.used - 1 : claim.used; // before this request
  c.header('X-Quota-Limit', String(quota));
  c.header('X-Quota-Remaining', String(Math.max(0, quota - used)));
  if (!claim.allowed) {
    throw new ApiError('QUOTA_EXCEEDED', `Monthly ${key.environment} quota of ${quota} requests is used up. It resets on ${lagosDay(period.end)}.`, {
      quota,
      used,
      resets_at: period.end.toISOString(),
    });
  }
  await next();
  // Idempotent replays set no billable flag, so they never count here.
  if (c.get('billable') === true && c.res.status < 300) c.header('X-Quota-Remaining', String(Math.max(0, quota - used - 1)));
  if (c.get('billable') === true && c.res.status < 300) background(c, alertQuota(key.ownerId, key.environment, used + 1, quota, period.end));
};

v1.use('/verify/*', authenticate);
v1.use('/verifications', authenticate);
v1.use('/verifications/*', authenticate);
v1.use('/issuers/*', authenticate);
v1.use('/account', authenticate);
v1.use('/usage', authenticate);
v1.use('/usage/*', authenticate);
v1.use('/webhooks', authenticate);
v1.use('/webhooks/*', authenticate);

/* ------------------------------------------------------- Input parsing */

interface ParsedFile {
  bytes: Buffer;
  fileName: string;
}

interface ParsedInput {
  fields: Record<string, unknown>;
  file: ParsedFile | null;
  rawForHash: string;
}

/** Accepts application/json (base64 files) or multipart/form-data (field "file"). */
async function parseInput(c: Context<V1Env>, fileFields: string[]): Promise<ParsedInput> {
  const type = c.req.header('content-type') ?? '';
  if (type.startsWith('multipart/form-data')) {
    const form = await c.req.parseBody().catch(() => null);
    if (!form) throw new ApiError('INVALID_REQUEST', 'The multipart body could not be parsed.');
    const fields: Record<string, unknown> = {};
    let file: ParsedFile | null = null;
    for (const [k, v] of Object.entries(form)) {
      if (typeof v === 'string') fields[k] = v;
      else if (v instanceof File && k === 'file') file = { bytes: Buffer.from(await v.arrayBuffer()), fileName: v.name || 'upload' };
    }
    if (typeof fields.async === 'string') fields.async = fields.async === 'true';
    return { fields, file, rawForHash: `${JSON.stringify(fields)}|${file ? sha256Hex(file.bytes) : ''}` };
  }
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    throw new ApiError('INVALID_REQUEST', 'Send a JSON body (Content-Type: application/json) or multipart/form-data.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('INVALID_REQUEST', 'The request body must be a JSON object.');
  let file: ParsedFile | null = null;
  for (const f of fileFields) {
    if (typeof body[f] === 'string') {
      const b64 = String(body[f]).replace(/^data:[^;]+;base64,/, '');
      if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw new ApiError('INVALID_REQUEST', `${f} must be base64-encoded.`);
      file = { bytes: Buffer.from(b64, 'base64'), fileName: typeof body.file_name === 'string' ? body.file_name.slice(0, 200) : 'upload' };
      break;
    }
  }
  return { fields: body, file, rawForHash: JSON.stringify(body) };
}

function optString(v: unknown, field: string, max: number): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new ApiError('INVALID_REQUEST', `${field} must be a string.`);
  if (v.length > max) throw new ApiError('INVALID_REQUEST', `${field} must be at most ${max} characters.`);
  return v.trim();
}

function metadataOf(v: unknown): Record<string, string> {
  if (v === undefined || v === null || v === '') return {};
  if (typeof v === 'string') {
    // Form uploads carry it as JSON text.
    try {
      v = JSON.parse(v);
    } catch {
      throw new ApiError('INVALID_REQUEST', 'metadata must be an object of string values. In a form upload, send it as JSON text.');
    }
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ApiError('INVALID_REQUEST', 'metadata must be an object of string values.');
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length > 20) throw new ApiError('INVALID_REQUEST', 'metadata may hold at most 20 keys.');
  const out: Record<string, string> = {};
  for (const [k, val] of entries) {
    if (k.length > 40 || typeof val !== 'string' || val.length > 500) throw new ApiError('INVALID_REQUEST', 'metadata keys ≤ 40 chars, values must be strings ≤ 500 chars.');
    out[k] = val;
  }
  return out;
}

async function uploadLimitBytes(ownerId: string): Promise<number> {
  const [settings, plan] = await Promise.all([getSettings(), planFor(ownerId)]);
  return Math.min(settings.upload_max_mb, plan.maxUploadMb) * 1024 * 1024;
}

/* ------------------------------------------------------- Verification jobs */

type JobType = 'url' | 'qr' | 'document' | 'issuer_document';

interface JobSpec {
  type: JobType;
  inputSummary: Record<string, unknown>;
  metadata: Record<string, string>;
  run: () => Promise<PublicResult>;
  /** Set for jobs that must run from the cron when async (long AI work). */
  queuedInput?: { fields: Record<string, unknown>; file: ParsedFile };
}

function verificationOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    object: 'verification',
    type: r.type,
    status: r.status,
    environment: r.environment,
    input: r.input_summary,
    metadata: r.metadata ?? {},
    result: r.status === 'completed' ? r.result : null,
    error: r.status === 'failed' ? { code: r.error_code, message: r.error_message } : null,
    created_at: iso(r.created_at),
    completed_at: iso(r.completed_at),
  };
}

function eventsFor(type: JobType, result: PublicResult): WebhookEvent[] {
  const ev: WebhookEvent[] = ['verification.completed'];
  if (result.verdict === 'high_risk') ev.push('verification.high_risk');
  if (type === 'url' && result.verdict === 'high_risk') ev.push('url.high_risk');
  if (type === 'qr' && (result.verdict === 'suspicious' || result.verdict === 'high_risk')) ev.push('qr.suspicious');
  if ((type === 'document' || type === 'issuer_document') && result.verdict === 'verified') ev.push('document.verified');
  if (type === 'document' && (result.verdict === 'suspicious' || result.verdict === 'high_risk')) ev.push('document.suspicious');
  return ev;
}

async function emit(key: Pick<ResolvedKey, 'ownerId' | 'environment'>, events: WebhookEvent[], data: Record<string, unknown>) {
  const ids: string[] = [];
  for (const e of events) ids.push(...(await enqueueEvent(key.ownerId, key.environment, e, data)));
  // First attempt right away; failures are retried by the cron trigger.
  await Promise.all(ids.map((id) => deliver(id).catch(() => undefined)));
}

/** A check that produced no result does not count towards the monthly quota. */
async function giveBack(ids: string[]): Promise<void> {
  if (ids.length) await db()`UPDATE api_requests SET billable = false WHERE verification_id = ANY(${ids}::text[]) AND method = 'POST' AND billable`;
}

/** Runs a job that was just created. */
async function executeJob(key: ResolvedKey, id: string, spec: JobSpec): Promise<void> {
  const claimed = await db()`UPDATE api_verifications SET status = 'processing', started_at = now() WHERE id = ${id} AND status = 'queued' RETURNING id`;
  if (claimed.length) await runClaimed(key, id, spec);
}

/** Runs a job already marked as processing, and saves what came out. */
async function runClaimed(key: ResolvedKey, id: string, spec: Pick<JobSpec, 'type' | 'run'>): Promise<void> {
  const sql = db();
  try {
    const result = await spec.run();
    const [row] = await sql`
      UPDATE api_verifications SET status = 'completed', result = ${JSON.stringify(result)}::jsonb, completed_at = now()
      WHERE id = ${id} AND status = 'processing' RETURNING *`;
    if (row) await emit(key, eventsFor(spec.type, result), { verification: verificationOut(row) });
  } catch (err) {
    const known = err instanceof ApiError;
    const code = known ? err.code : 'VERIFICATION_FAILED';
    const message = known ? err.message : 'The verification could not be completed. No result was produced; retry the request.';
    console.error(`[v1] job ${id} failed:`, err);
    const [row] = await sql`
      UPDATE api_verifications SET status = 'failed', error_code = ${code}, error_message = ${message}, completed_at = now()
      WHERE id = ${id} AND status = 'processing' RETURNING *`;
    if (row) await giveBack([id]);
    if (row) await emit(key, ['verification.failed'], { verification: verificationOut(row) });
  }
}

/**
 * Ends jobs that never finished: the uploaded file goes, and the developer is
 * told. Waiting documents are timed from their arrival, running ones from
 * their start, each with its own limit. `id` narrows it to one job (someone is reading it).
 */
export async function failTimedOutJobs(id: string | null = null): Promise<number> {
  const sql = db();
  const rows = await sql`
    WITH ended AS (
      UPDATE api_verifications SET status = 'failed', error_code = 'VERIFICATION_TIMEOUT',
        error_message = 'The verification did not finish in time. Retry the request.', completed_at = now()
      WHERE status IN ('queued', 'processing') AND (${id}::text IS NULL OR id = ${id})
        AND COALESCE(started_at, created_at) < now() - make_interval(mins => CASE WHEN type <> 'document' THEN ${JOB_TIMEOUT_MINUTES}::int
              WHEN started_at IS NULL THEN ${DOCUMENT_WAIT_MINUTES}::int ELSE ${DOCUMENT_TIMEOUT_MINUTES}::int END)
      RETURNING *),
    gone AS (DELETE FROM api_job_inputs WHERE verification_id IN (SELECT id FROM ended))
    SELECT * FROM ended`;
  await giveBack(rows.map((r) => String(r.id)));
  await Promise.all(rows.map((r) => emit({ ownerId: String(r.owner_id), environment: r.environment as ApiEnvironment }, ['verification.failed'], { verification: verificationOut(r) }).catch((err) => console.error('[v1] timeout notice failed:', err))));
  return rows.length;
}

/**
 * Creates the job and either waits for it (default) or returns 202 and
 * finishes in the background (async: true). Idempotency-Key makes retries safe.
 */
async function submit(c: Context<V1Env>, input: ParsedInput, build: () => Promise<JobSpec>) {
  const key = c.get('apiKey')!;
  const idemKey = c.req.header('idempotency-key')?.trim();
  if (idemKey !== undefined && (idemKey.length < 1 || idemKey.length > 255)) {
    throw new ApiError('INVALID_REQUEST', 'Idempotency-Key must be 1–255 characters.');
  }
  if (idemKey) {
    const claim = await claimIdempotency(key.id, idemKey, sha256Hex(`${c.req.method} ${c.req.path}|${input.rawForHash}`));
    if (claim.kind === 'replay') {
      c.header('Idempotent-Replayed', 'true');
      return c.json(claim.body as object, claim.status as 200);
    }
    if (claim.kind === 'conflict') {
      throw new ApiError(
        'IDEMPOTENCY_CONFLICT',
        claim.reason === 'in_progress'
          ? 'A request with this Idempotency-Key is still being processed.'
          : 'This Idempotency-Key was already used with a different request body.'
      );
    }
  }
  try {
    const spec = await build();
    const id = newVerificationId();
    const sql = db();
    const [row] = await sql`
      INSERT INTO api_verifications (id, key_id, owner_id, org_id, environment, type, status, input_summary, metadata)
      VALUES (${id}, ${key.id}, ${key.ownerId}, ${key.orgId}, ${key.environment}, ${spec.type}, 'queued',
              ${JSON.stringify(spec.inputSummary)}::jsonb, ${JSON.stringify(spec.metadata)}::jsonb)
      RETURNING *`;
    c.set('billable', true);
    c.set('verificationId', id);
    let status: 200 | 202;
    let body: unknown;
    if (input.fields.async === true) {
      if (spec.queuedInput) {
        // Picked up by the cron within about a minute.
        await sql`INSERT INTO api_job_inputs (verification_id, fields, file_base64, file_name)
                  VALUES (${id}, ${JSON.stringify(spec.queuedInput.fields)}::jsonb, ${spec.queuedInput.file.bytes.toString('base64')}, ${spec.queuedInput.file.fileName})`;
      } else {
        background(c, executeJob(key, id, spec));
      }
      status = 202;
      body = { success: true, data: { ...verificationOut(row), status: spec.queuedInput ? 'queued' : 'processing' }, meta: meta(c) };
    } else {
      await executeJob(key, id, spec);
      const [done] = await sql`SELECT * FROM api_verifications WHERE id = ${id}`;
      if (done.status === 'failed') c.set('billable', false);
      status = 200;
      body = { success: true, data: verificationOut(done), meta: meta(c) };
    }
    if (idemKey) await storeIdempotency(key.id, idemKey, status, body);
    return c.json(body as object, status);
  } catch (err) {
    if (idemKey) {
      if (err instanceof ApiError && err.status < 500) {
        const body = { success: false, error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) }, meta: meta(c) };
        await storeIdempotency(key.id, idemKey, err.status, body);
      } else {
        await releaseIdempotency(key.id, idemKey);
      }
    }
    throw err;
  }
}

/* -------------------------------------------------------------- URL / QR */

async function runUrl(raw: string, intendedPurpose?: string, expectedDomain?: string): Promise<PublicResult> {
  const settings = await getSettings();
  const report = signReport(
    await analyzeUrl({
      rawInput: raw,
      intendedPurpose,
      expectedDomain,
      minProvidersForSafe: settings.intel_min_providers_for_safe,
      disabledProviders: settings.providers_disabled,
    })
  );
  return urlResult(report);
}

v1.post('/verify/url', scope('urls:verify'), acceptVerification, async (c) => {
  const input = await parseInput(c, []);
  const url = optString(input.fields.url, 'url', 4096);
  if (!url) throw new ApiError('INVALID_REQUEST', 'url is required.');
  const intended = optString(input.fields.intended_purpose, 'intended_purpose', 300);
  const expected = optString(input.fields.expected_domain, 'expected_domain', 200);
  const metadata = metadataOf(input.fields.metadata);
  return submit(c, input, async () => ({
    type: 'url',
    inputSummary: { url, intended_purpose: intended ?? null, expected_domain: expected ?? null },
    metadata,
    run: () => runUrl(url, intended, expected),
  }));
});

v1.post('/verify/qr', scope('qr:verify'), acceptVerification, async (c) => {
  const input = await parseInput(c, ['image_base64']);
  const metadata = metadataOf(input.fields.metadata);
  const intended = optString(input.fields.intended_purpose, 'intended_purpose', 300);
  const expected = optString(input.fields.expected_domain, 'expected_domain', 200);
  let payload = optString(input.fields.payload, 'payload', 4096);
  let source: 'payload' | 'image' = 'payload';
  if (!payload) {
    if (!input.file) throw new ApiError('INVALID_REQUEST', 'Send either payload (the decoded QR text) or an image (file / image_base64).');
    const key = c.get('apiKey')!;
    if (input.file.bytes.length > (await uploadLimitBytes(key.ownerId))) throw new ApiError('FILE_TOO_LARGE', 'The image exceeds your upload limit.');
    const mime = sniffDocumentType(input.file.bytes);
    if (mime !== 'image/png' && mime !== 'image/jpeg') throw new ApiError('UNSUPPORTED_FILE_TYPE', 'QR images must be PNG or JPEG.');
    try {
      payload = decodeQrImage(input.file.bytes, mime) ?? undefined;
    } catch (err) {
      throw new ApiError('INVALID_REQUEST', err instanceof QrDecodeError ? err.message : 'The image could not be read.');
    }
    if (!payload) throw new ApiError('QR_NOT_FOUND', 'No QR code was found in the image. Use a sharper, well-lit, uncropped image.');
    source = 'image';
  }
  const qrPayload = payload.slice(0, 4096);
  return submit(c, input, async () => ({
    type: 'qr',
    inputSummary: { payload: qrPayload, source },
    metadata,
    run: async () => {
      if (isSignedQrPayload(qrPayload)) {
        // Sandbox checks do not count as somebody checking the issuer's document.
        const { token, profileName } = await checkSignedCode(qrPayload, c.get('apiKey')!.environment === 'live' ? 'api' : null);
        return issuerCodeResult(token, { profileName, payload: qrPayload, source, referenceId: sha256Hex(Buffer.from(qrPayload)).slice(0, 16), unused: Boolean(intended || expected) });
      }
      const r = await runUrl(qrPayload, intended, expected);
      return { ...r, details: { ...r.details, qr_payload: qrPayload, decoded_from: source } };
    },
  }));
});

/* --------------------------------------------------------------- Documents */

async function readDocument(c: Context<V1Env>, input: ParsedInput): Promise<{ bytes: Buffer; mime: DocumentMime; fileName: string; sha256: string }> {
  if (!input.file) throw new ApiError('INVALID_REQUEST', 'Attach the document as multipart field "file" or JSON field "file_base64".');
  const key = c.get('apiKey')!;
  const { bytes } = input.file;
  if (bytes.length === 0) throw new ApiError('INVALID_REQUEST', 'The file is empty.');
  const max = await uploadLimitBytes(key.ownerId);
  if (bytes.length > max) throw new ApiError('FILE_TOO_LARGE', `The file exceeds the ${Math.round(max / 1048576)} MB limit.`, { max_bytes: max });
  const mime = sniffDocumentType(bytes);
  if (!mime) throw new ApiError('UNSUPPORTED_FILE_TYPE', 'Only PDF, PNG and JPEG files are supported (checked by file content, not extension).');
  return { bytes, mime, fileName: input.file.fileName.slice(0, 200), sha256: sha256Hex(bytes) };
}

interface DocInput {
  bytes: Buffer;
  mime: DocumentMime;
  fileName: string;
  sha256: string;
}

function documentFields(fields: Record<string, unknown>) {
  return {
    claimedCategory: optString(fields.claimed_category, 'claimed_category', 100),
    expectedIssuer: optString(fields.expected_issuer, 'expected_issuer', 140),
    expectedDomain: optString(fields.expected_domain, 'expected_domain', 200),
  };
}

async function runDocument(key: ResolvedKey, doc: DocInput, fields: Record<string, unknown>): Promise<PublicResult> {
  const { claimedCategory, expectedIssuer, expectedDomain } = documentFields(fields);
  const sql = db();
  const settings = await getSettings();
  const [authoritativeMatch, dupes] = await Promise.all([
    lookupAuthoritativeHash(doc.sha256),
    sql`SELECT id FROM api_verifications WHERE owner_id = ${key.ownerId} AND environment = ${key.environment}
        AND type = 'document' AND input_summary->>'sha256' = ${doc.sha256} AND status = 'completed' ORDER BY created_at DESC LIMIT 3`,
  ]);
  let qrPayloads: string[] = [];
  if (doc.mime !== 'application/pdf') {
    try {
      const p = decodeQrImage(doc.bytes, doc.mime);
      if (p) qrPayloads = [p.slice(0, 4096)];
    } catch {
      qrPayloads = [];
    }
  }
  const base64 = doc.bytes.toString('base64');
  const report = signReport(
    await analyzeDocument({
      fileName: doc.fileName,
      mimeType: doc.mime,
      fileSizeBytes: doc.bytes.length,
      rawBase64: base64,
      // Gemini reads PDFs natively, so the analysed input is always the exact file.
      pageImagesBase64: [{ mimeType: doc.mime, data: base64 }],
      inputBinding: 'exact_file',
      pageCount: doc.mime === 'application/pdf' ? pdfPageCount(doc.bytes) : 1,
      embeddedQrPayloads: qrPayloads,
      claimedCategory,
      expectedIssuer,
      expectedDomain,
      authoritativeMatch,
      duplicateMatch: dupes.length
        ? { detected: true, details: `This exact file was verified before through the API (${dupes.map((d) => d.id).join(', ')}).` }
        : { detected: false, details: 'No earlier API verification of this exact file in this environment.' },
      minProvidersForSafe: settings.intel_min_providers_for_safe,
      disabledProviders: settings.providers_disabled,
      // Paid per document, so test keys do not use it.
      documentIntelligence: settings.document_intelligence_enabled && key.environment === 'live',
    })
  );
  // Sandbox checks are a developer trying things out, not somebody checking a document.
  if (key.environment === 'live') await recordDocumentCheck(report.issuerVerification, authoritativeMatch, 'api');
  const result = documentResult(report);
  if (doc.mime === 'application/pdf') result.limitations.push('QR codes inside PDFs are not extracted by the API yet; submit them to /v1/verify/qr.');
  return result;
}

v1.post('/verify/document', scope('documents:verify'), acceptVerification, async (c) => {
  const input = await parseInput(c, ['file_base64']);
  const doc = await readDocument(c, input);
  const key = c.get('apiKey')!;
  documentFields(input.fields); // validate before accepting
  const metadata = metadataOf(input.fields.metadata);
  const fields = { claimed_category: input.fields.claimed_category, expected_issuer: input.fields.expected_issuer, expected_domain: input.fields.expected_domain };
  return submit(c, input, async () => ({
    type: 'document',
    inputSummary: { file_name: doc.fileName, mime_type: doc.mime, file_size_bytes: doc.bytes.length, sha256: doc.sha256 },
    metadata,
    run: () => runDocument(key, doc, fields),
    queuedInput: { fields, file: { bytes: doc.bytes, fileName: doc.fileName } },
  }));
});

/**
 * Takes one waiting document and its file, in one step, so two runs at the same
 * moment never get the same one. Whoever had the fewest documents started
 * lately goes first: a large batch from one account does not hold up the rest.
 */
async function claimDocument(): Promise<Record<string, unknown> | null> {
  const [job] = await db()`
    WITH pick AS (
      SELECT v.id FROM api_verifications v
      WHERE v.status = 'queued' AND EXISTS (SELECT 1 FROM api_job_inputs i WHERE i.verification_id = v.id)
      ORDER BY (SELECT count(*) FROM api_verifications r WHERE r.owner_id = v.owner_id AND r.type = 'document'
                  AND r.created_at > now() - interval '2 hours' AND r.started_at > now() - interval '10 minutes'), v.created_at
      LIMIT 1 FOR UPDATE OF v SKIP LOCKED),
    job AS (UPDATE api_verifications SET status = 'processing', started_at = now() WHERE id IN (SELECT id FROM pick) RETURNING *),
    input AS (DELETE FROM api_job_inputs WHERE verification_id IN (SELECT id FROM pick) RETURNING *)
    SELECT job.id, job.key_id, job.owner_id, job.org_id, job.environment, input.fields, input.file_base64, input.file_name
    FROM job JOIN input ON input.verification_id = job.id`;
  return job ?? null;
}

async function runQueued(j: Record<string, unknown>): Promise<void> {
  const key: ResolvedKey = {
    id: String(j.key_id),
    ownerId: String(j.owner_id),
    orgId: (j.org_id as string | null) ?? null,
    environment: j.environment as ApiEnvironment,
    scopes: [],
    name: '',
  };
  const bytes = Buffer.from(String(j.file_base64), 'base64');
  const mime = sniffDocumentType(bytes);
  const fields = (j.fields as Record<string, unknown>) ?? {};
  await runClaimed(key, String(j.id), {
    type: 'document',
    run: async () => {
      if (!mime) throw new ApiError('UNSUPPORTED_FILE_TYPE', 'Unsupported file type.');
      return runDocument(key, { bytes, mime, fileName: String(j.file_name ?? 'upload'), sha256: sha256Hex(bytes) }, fields);
    },
  });
}

/**
 * Cron: works through waiting documents, three at a time (files of up to 10 MB
 * share the Worker's memory). Starts at most `max`, none after `startWithinMs`;
 * the next minute's run carries on.
 */
export async function processQueuedJobs(max = 12, startWithinMs = 45_000): Promise<number> {
  const until = Date.now() + startWithinMs;
  let started = 0;
  const lane = async () => {
    while (started < max && Date.now() < until) {
      started++;
      const job = await claimDocument();
      if (!job) return void started--;
      await runQueued(job);
    }
  };
  await Promise.all([lane(), lane(), lane()]);
  return started;
}

/* ----------------------------------------------------------------- Issuers */

v1.post('/issuers/verify-document', scope('issuers:verify'), acceptVerification, async (c) => {
  const input = await parseInput(c, ['file_base64']);
  let sha256 = optString(input.fields.sha256, 'sha256', 64)?.toLowerCase();
  let fileName: string | null = null;
  if (sha256) {
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new ApiError('INVALID_REQUEST', 'sha256 must be 64 hexadecimal characters.');
  } else {
    const doc = await readDocument(c, input);
    sha256 = doc.sha256;
    fileName = doc.fileName;
  }
  const hash = sha256;
  const metadata = metadataOf(input.fields.metadata);
  return submit(c, input, async () => ({
    type: 'issuer_document',
    inputSummary: { sha256: hash, file_name: fileName },
    metadata,
    run: async () => {
      const m = await lookupAuthoritativeHash(hash);
      if (c.get('apiKey')!.environment === 'live') await recordDocumentCheck(null, m, 'api');
      const verified = m.matched && m.status === 'active';
      const revoked = m.matched && m.status === 'revoked';
      return {
        verdict: verified ? 'verified' : revoked ? 'high_risk' : 'inconclusive',
        risk_score: verified ? 0 : revoked ? 95 : 50,
        classification: verified ? 'low_risk' : revoked ? 'critical_risk' : 'elevated_risk',
        summary: verified
          ? `Issued by ${m.organizationName}, a verified issuer (ref ${m.referenceNumber}).`
          : revoked
          ? `${m.organizationName} has revoked this document (ref ${m.referenceNumber}).`
          : 'No verified issuer has registered this exact file.',
        findings: revoked
          ? [{ type: 'issuer_revoked', severity: 'critical', description: 'The issuing organisation revoked this document.', source: 'issuer_registry', impact: 95 }]
          : [],
        recommendations: verified
          ? ['The file matches the issuer record byte for byte. Confirm the holder’s identity separately.']
          : revoked
          ? ['Do not accept this document.', 'Contact the issuer for the current status.']
          : ['Ask the issuer to confirm the document, or run a full analysis with /v1/verify/document.'],
        providers: [],
        provider_coverage: null,
        limitations: verified || revoked ? [] : ['Only exact files registered by ChekueIT-verified organisations can be confirmed.'],
        reference_id: hash.slice(0, 16),
        report_signature: null,
        details: {
          sha256: hash,
          issuer_match: {
            matched: m.matched,
            issuer_verified: m.issuerVerified ?? false,
            organization_name: m.organizationName ?? null,
            record_status: m.status ?? null,
            reference_number: m.referenceNumber ?? null,
            issued_date: m.issuedDate ?? null,
            unverified_issuer_claims: m.unverifiedIssuerClaims ?? 0,
          },
        },
      } satisfies PublicResult;
    },
  }));
});

/* ----------------------------------------------------- Verification reads */

async function readOwned(c: Context<V1Env>, id: string, type?: JobType) {
  const key = c.get('apiKey')!;
  if (!/^ver_[a-f0-9]{24}$/.test(id)) throw new ApiError('VERIFICATION_NOT_FOUND', 'No verification with this id.');
  const sql = db();
  // Tenant isolation: same owner (or same organisation for org keys) and same environment.
  const [row] = await sql`
    SELECT * FROM api_verifications
    WHERE id = ${id} AND environment = ${key.environment}
      AND (owner_id = ${key.ownerId} OR (${key.orgId}::text IS NOT NULL AND org_id = ${key.orgId}))`;
  if (!row || (type && row.type !== type)) throw new ApiError('VERIFICATION_NOT_FOUND', 'No verification with this id.');
  // A job stuck past the timeout is reported as failed rather than "processing" forever.
  if ((row.status === 'queued' || row.status === 'processing') && (await failTimedOutJobs(id))) {
    const [now] = await sql`SELECT * FROM api_verifications WHERE id = ${id}`;
    return verificationOut(now ?? row);
  }
  return verificationOut(row);
}

v1.get('/verifications/:id', scope('verifications:read'), async (c) => ok(c, await readOwned(c, c.req.param('id'))));
v1.get('/verify/url/:id', scope('verifications:read'), async (c) => ok(c, await readOwned(c, c.req.param('id'), 'url')));
v1.get('/verify/qr/:id', scope('verifications:read'), async (c) => ok(c, await readOwned(c, c.req.param('id'), 'qr')));
v1.get('/verify/document/:id', scope('verifications:read'), async (c) => ok(c, await readOwned(c, c.req.param('id'), 'document')));

v1.get('/verifications', scope('verifications:read'), async (c) => {
  const key = c.get('apiKey')!;
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 20, 1), 100);
  const type = c.req.query('type');
  if (type && !['url', 'qr', 'document', 'issuer_document'].includes(type)) throw new ApiError('INVALID_REQUEST', 'type must be url, qr, document or issuer_document.');
  const status = c.req.query('status');
  if (status && !['queued', 'processing', 'completed', 'failed'].includes(status)) throw new ApiError('INVALID_REQUEST', 'status must be queued, processing, completed or failed.');
  const after = c.req.query('starting_after');
  if (after && !/^ver_[a-f0-9]{24}$/.test(after)) throw new ApiError('INVALID_REQUEST', 'starting_after must be a verification id.');
  const sql = db();
  const rows = await sql`
    SELECT * FROM api_verifications v
    WHERE environment = ${key.environment}
      AND (owner_id = ${key.ownerId} OR (${key.orgId}::text IS NOT NULL AND org_id = ${key.orgId}))
      AND (${type ?? null}::text IS NULL OR type = ${type ?? null})
      AND (${status ?? null}::text IS NULL OR status = ${status ?? null})
      AND (${after ?? null}::text IS NULL OR (created_at, id) < (SELECT created_at, id FROM api_verifications WHERE id = ${after ?? null}))
    ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit).map(verificationOut);
  return ok(c, { object: 'list', data: page, has_more: rows.length > limit, next_cursor: rows.length > limit ? page[page.length - 1].id : null });
});

/* --------------------------------------------------------- Account / usage */

v1.get('/account', scope('usage:read'), async (c) => {
  const key = c.get('apiKey')!;
  const plan = await planFor(key.ownerId);
  return ok(c, {
    object: 'account',
    environment: key.environment,
    key: { id: key.id, name: key.name, scopes: key.scopes },
    organization_id: key.orgId,
    plan: {
      id: plan.id,
      name: plan.name,
      monthly_quota: key.environment === 'live' ? plan.liveMonthlyQuota : plan.testMonthlyQuota,
      rate_limit_per_minute: plan.ratePerMinute,
      max_upload_mb: plan.maxUploadMb,
    },
    available_scopes: API_SCOPES,
  });
});

v1.get('/usage', scope('usage:read'), async (c) => {
  const key = c.get('apiKey')!;
  const plan = await planFor(key.ownerId);
  const sql = db();
  const period = await usageWindow(key.ownerId);
  const start = period.start.toISOString();
  const [totals] = await sql`
    SELECT count(*)::int AS requests,
           count(*) FILTER (WHERE status_code < 400)::int AS succeeded,
           count(*) FILTER (WHERE status_code >= 400)::int AS failed,
           count(*) FILTER (WHERE billable)::int AS billable,
           COALESCE(round(avg(duration_ms)), 0)::int AS avg_ms
    FROM api_requests WHERE owner_id = ${key.ownerId} AND environment = ${key.environment} AND created_at >= ${start} AND status_code <> 102`;
  const byEndpoint = await sql`
    SELECT endpoint, count(*)::int AS requests FROM api_requests
    WHERE owner_id = ${key.ownerId} AND environment = ${key.environment} AND created_at >= ${start} AND status_code <> 102
    GROUP BY endpoint ORDER BY requests DESC LIMIT 20`;
  const quota = key.environment === 'live' ? plan.liveMonthlyQuota : plan.testMonthlyQuota;
  return ok(c, {
    object: 'usage',
    environment: key.environment,
    period: { start, end: period.end.toISOString() },
    quota: { limit: quota, used: totals.billable, remaining: Math.max(0, quota - totals.billable) },
    requests: { total: totals.requests, succeeded: totals.succeeded, failed: totals.failed, average_duration_ms: totals.avg_ms },
    by_endpoint: byEndpoint,
    billing_note: 'Every accepted request counts toward the quota, reads included. Rejected requests (auth, validation, rate limit) and checks that failed are free. Reads keep working after the quota is used up.',
  });
});

v1.get('/usage/history', scope('usage:read'), async (c) => {
  const key = c.get('apiKey')!;
  const days = Math.min(Math.max(Number(c.req.query('days')) || 30, 1), 90);
  const sql = db();
  const rows = await sql`
    SELECT to_char(d, 'YYYY-MM-DD') AS date,
           (SELECT count(*)::int FROM api_requests r WHERE r.owner_id = ${key.ownerId} AND r.environment = ${key.environment}
              AND r.created_at >= d AND r.created_at < d + interval '1 day') AS requests,
           (SELECT count(*)::int FROM api_requests r WHERE r.owner_id = ${key.ownerId} AND r.environment = ${key.environment}
              AND r.billable AND r.created_at >= d AND r.created_at < d + interval '1 day') AS billable,
           (SELECT count(*)::int FROM api_requests r WHERE r.owner_id = ${key.ownerId} AND r.environment = ${key.environment}
              AND r.status_code >= 400 AND r.created_at >= d AND r.created_at < d + interval '1 day') AS failed
    FROM generate_series(date_trunc('day', now()) - (${days - 1} || ' days')::interval, date_trunc('day', now()), interval '1 day') AS d
    ORDER BY d`;
  return ok(c, { object: 'list', environment: key.environment, data: rows });
});

/* ---------------------------------------------------------------- Webhooks */

function endpointOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    object: 'webhook_endpoint',
    url: r.url,
    description: r.description ?? null,
    events: r.events,
    environment: r.environment,
    status: r.status,
    disabled_reason: r.disabled_reason ?? null,
    secret_prefix: r.secret_prefix,
    created_at: iso(r.created_at),
  };
}

v1.post('/webhooks', scope('webhooks:manage'), async (c) => {
  const key = c.get('apiKey')!;
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw new ApiError('INVALID_REQUEST', 'Send a JSON body.');
  const check = await validateWebhookUrl(body.url);
  if (check.ok === false) throw new ApiError('INVALID_REQUEST', check.error);
  const events = Array.isArray(body.events) ? [...new Set(body.events.map(String))] : [];
  if (!events.length || events.some((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e))) {
    throw new ApiError('INVALID_REQUEST', `events must be a non-empty list of: ${WEBHOOK_EVENTS.join(', ')}.`);
  }
  const description = optString(body.description, 'description', 200) ?? null;
  const plan = await planFor(key.ownerId);
  const sql = db();
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM webhook_endpoints WHERE owner_id = ${key.ownerId}`;
  if (n >= plan.maxWebhooks) throw new ApiError('LIMIT_REACHED', `Your plan allows ${plan.maxWebhooks} webhook endpoints.`);
  const secret = newWebhookSecret();
  const id = `whk_${sha256Hex(secret + Date.now()).slice(0, 24)}`;
  const [row] = await sql`
    INSERT INTO webhook_endpoints (id, owner_id, org_id, environment, url, description, events, secret_encrypted, secret_prefix)
    VALUES (${id}, ${key.ownerId}, ${key.orgId}, ${key.environment}, ${check.url}, ${description}, ${events},
            ${encryptSecret(secret)}, ${secret.slice(0, 12)})
    RETURNING *`;
  // The signing secret is shown once.
  return ok(c, { ...endpointOut(row), secret }, 201);
});

v1.get('/webhooks', scope('webhooks:manage'), async (c) => {
  const key = c.get('apiKey')!;
  const sql = db();
  const rows = await sql`SELECT * FROM webhook_endpoints WHERE owner_id = ${key.ownerId} AND environment = ${key.environment} ORDER BY created_at DESC`;
  return ok(c, { object: 'list', data: rows.map(endpointOut), has_more: false });
});

async function ownedEndpoint(c: Context<V1Env>) {
  const key = c.get('apiKey')!;
  const id = c.req.param('id') ?? '';
  if (!/^whk_[a-f0-9]{24}$/.test(id)) throw new ApiError('WEBHOOK_NOT_FOUND', 'No webhook endpoint with this id.');
  const sql = db();
  const [row] = await sql`SELECT * FROM webhook_endpoints WHERE id = ${id} AND owner_id = ${key.ownerId} AND environment = ${key.environment}`;
  if (!row) throw new ApiError('WEBHOOK_NOT_FOUND', 'No webhook endpoint with this id.');
  return row;
}

v1.get('/webhooks/:id', scope('webhooks:manage'), async (c) => ok(c, endpointOut(await ownedEndpoint(c))));

v1.delete('/webhooks/:id', scope('webhooks:manage'), async (c) => {
  const row = await ownedEndpoint(c);
  const sql = db();
  await sql`DELETE FROM webhook_endpoints WHERE id = ${row.id}`;
  return ok(c, { id: row.id, object: 'webhook_endpoint', deleted: true });
});

v1.post('/webhooks/:id/test', scope('webhooks:manage'), async (c) => {
  const key = c.get('apiKey')!;
  const row = await ownedEndpoint(c);
  const [id] = await enqueueEvent(key.ownerId, key.environment, 'webhook.test', { message: 'Test event from ChekueIT.' }, String(row.id));
  const outcome = id ? await deliver(id) : { status: 'failed', statusCode: null };
  return ok(c, { delivery_id: id ?? null, status: outcome.status, response_status: outcome.statusCode });
});

/* ------------------------------------------------------------- Legacy alias */

/** Deprecated: POST /api/v1/verify (pre-2026-12 contract). Use /v1/verify/url. */
v1.post('/verify', authenticate, scope('urls:verify'), acceptVerification, async (c) => {
  c.header('Deprecation', 'true');
  c.header('Link', '</api/v1/verify/url>; rel="successor-version"');
  const input = await parseInput(c, []);
  const url = optString(input.fields.url, 'url', 4096);
  if (!url) throw new ApiError('INVALID_REQUEST', 'url is required.');
  const intended = optString(input.fields.intendedPurpose ?? input.fields.intended_purpose, 'intendedPurpose', 300);
  const expected = optString(input.fields.expectedDomain ?? input.fields.expected_domain, 'expectedDomain', 200);
  return submit(c, input, async () => ({
    type: 'url',
    inputSummary: { url, intended_purpose: intended ?? null, expected_domain: expected ?? null },
    metadata: {},
    run: () => runUrl(url, intended, expected),
  }));
});

// A catch-all route (not notFound): a mounted sub-app's notFound is not used by the parent app.
v1.all('*', (c) => fail(c, new ApiError('NOT_FOUND', `No endpoint ${c.req.method} ${c.req.path}. See /developers/docs/api-reference.`)));

export type { ApiErrorCode, ApiEnvironment };
