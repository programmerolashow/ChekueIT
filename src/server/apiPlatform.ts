/**
 * Public API platform primitives: key format and hashing, scopes, plans,
 * quotas, rate limits, idempotency and the response envelope. Everything here
 * reads from the database; nothing is configured in env vars.
 */
import crypto from 'node:crypto';
import { db } from './db.ts';
import { CLOSED_STATUSES, KEY_ROLES } from './org.ts';

export type ApiEnvironment = 'test' | 'live';

/** Scopes that exist and are enforced. Anything else is rejected at key creation. */
export const API_SCOPES = [
  'urls:verify',
  'qr:verify',
  'documents:verify',
  'issuers:verify',
  'verifications:read',
  'usage:read',
  'webhooks:manage',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export const SCOPE_DESCRIPTIONS: Record<ApiScope, string> = {
  'urls:verify': 'Submit URLs for threat analysis',
  'qr:verify': 'Submit QR images or payloads',
  'documents:verify': 'Submit PDF, PNG or JPEG documents',
  'issuers:verify': 'Check a document fingerprint against verified issuers',
  'verifications:read': 'Read verification results and history',
  'usage:read': 'Read account, plan and usage',
  'webhooks:manage': 'Create, list, test and delete webhook endpoints',
};

export function isApiScope(v: unknown): v is ApiScope {
  return typeof v === 'string' && (API_SCOPES as readonly string[]).includes(v);
}

/* ------------------------------------------------------------------ Keys */

const KEY_RE = /^chk_(test|live)_[a-f0-9]{48}$/;

export function generateApiKey(env: ApiEnvironment): { secret: string; prefix: string; hash: string } {
  const secret = `chk_${env}_${crypto.randomBytes(24).toString('hex')}`;
  return { secret, prefix: secret.slice(0, 17), hash: hashApiKey(secret) };
}

/** Keys carry 192 bits of entropy, so a fast SHA-256 is the right hash (as Stripe/GitHub do). */
export function hashApiKey(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

/** Accepts the legacy 48-hex `chk_live_` format too (keys issued before 0006). */
export function parseApiKey(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  return KEY_RE.test(s) ? s : null;
}

export interface ResolvedKey {
  id: string;
  ownerId: string;
  orgId: string | null;
  environment: ApiEnvironment;
  scopes: ApiScope[];
  name: string;
  /** The organisation it belongs to is suspended: reading works, new checks do not. */
  orgClosed?: boolean;
}

export type KeyProblem = 'INVALID_API_KEY' | 'API_KEY_REVOKED' | 'API_KEY_EXPIRED' | 'ACCOUNT_SUSPENDED' | 'API_ACCESS_SUSPENDED' | 'DEVELOPER_NOT_VERIFIED';

export async function resolveApiKey(secret: string): Promise<{ key: ResolvedKey } | { problem: KeyProblem }> {
  const sql = db();
  const [r] = await sql`
    SELECT k.id, k.owner_id, k.org_id, k.environment, k.scopes, k.name, k.status, k.expires_at,
           (k.org_id IS NULL OR EXISTS (SELECT 1 FROM organization_members m
              WHERE m.org_id = k.org_id AND m.user_id = k.owner_id AND m.suspended_at IS NULL AND m.member_role = ANY(${KEY_ROLES}))) AS org_ok,
           EXISTS (SELECT 1 FROM organizations o WHERE o.id = k.org_id AND o.verification_status = ANY(${CLOSED_STATUSES})) AS org_closed,
           developer_identity_ok(k.owner_id) AS identity_ok, u.status AS user_status, a.access AS api_access,
           (u.developer_enabled OR EXISTS (SELECT 1 FROM admin_roles ar WHERE ar.user_id = k.owner_id AND ar.role IN ('SUPER_ADMIN', 'ADMIN'))) AS developer_ok
    FROM api_keys k
    JOIN app_users u ON u.id = k.owner_id
    LEFT JOIN api_accounts a ON a.user_id = k.owner_id
    WHERE k.key_hash = ${hashApiKey(secret)}`;
  if (!r) return { problem: 'INVALID_API_KEY' };
  // Someone who left the organisation, or may now only view it, must not keep reading its checks.
  if (r.status !== 'active' || r.org_ok !== true) return { problem: 'API_KEY_REVOKED' };
  if (r.expires_at && new Date(String(r.expires_at)) <= new Date()) return { problem: 'API_KEY_EXPIRED' };
  if (r.user_status === 'suspended') return { problem: 'ACCOUNT_SUSPENDED' };
  // Developer tools turned off (by the user or an admin): keys are kept but refused.
  if (r.api_access === 'suspended' || r.developer_ok !== true) return { problem: 'API_ACCESS_SUSPENDED' };
  if (r.identity_ok !== true) return { problem: 'DEVELOPER_NOT_VERIFIED' };
  // The key's environment prefix must agree with the stored environment.
  const env = secret.startsWith('chk_test_') ? 'test' : 'live';
  if (env !== r.environment) return { problem: 'INVALID_API_KEY' };
  return {
    key: {
      id: String(r.id),
      ownerId: String(r.owner_id),
      orgId: (r.org_id as string | null) ?? null,
      environment: env,
      scopes: ((r.scopes as string[]) ?? []).filter(isApiScope),
      name: String(r.name),
      orgClosed: r.org_closed === true,
    },
  };
}

/* ----------------------------------------------------------------- Plans */

export interface ApiPlan {
  id: string;
  name: string;
  liveMonthlyQuota: number;
  testMonthlyQuota: number;
  ratePerMinute: number;
  maxUploadMb: number;
  maxKeys: number;
  maxWebhooks: number;
}

function planOut(r: Record<string, unknown>): ApiPlan {
  return {
    id: String(r.id),
    name: String(r.name),
    liveMonthlyQuota: Number(r.live_monthly_quota),
    testMonthlyQuota: Number(r.test_monthly_quota),
    ratePerMinute: Number(r.rate_per_minute),
    maxUploadMb: Number(r.max_upload_mb),
    maxKeys: Number(r.max_keys),
    maxWebhooks: Number(r.max_webhooks),
  };
}

export async function planFor(userId: string): Promise<ApiPlan> {
  const sql = db();
  const [r] = await sql`
    SELECT p.* FROM api_plans p
    WHERE p.id = effective_plan_id(${userId})`;
  if (!r) {
    console.error('[api] api_plans has no default row.');
    throw new Error('Developer access is not available right now.');
  }
  return planOut(r);
}

export async function listPlans(): Promise<ApiPlan[]> {
  const sql = db();
  const rows = await sql`SELECT * FROM api_plans ORDER BY live_monthly_quota`;
  return rows.map(planOut);
}

/** Accepted API requests in the owner's current month (see usage_window()), in one environment. */
export async function usedThisPeriod(ownerId: string, env: ApiEnvironment): Promise<number> {
  const sql = db();
  const [r] = await sql`
    SELECT count(*)::int AS n FROM api_requests
    WHERE owner_id = ${ownerId} AND environment = ${env} AND billable AND created_at >= (SELECT starts_at FROM usage_window(${ownerId}))`;
  return Number(r.n);
}

/**
 * Logs a request as soon as it arrives and counts it against the key's limit per
 * minute. Counting and adding happen under one lock, so requests sent at the
 * same moment cannot all slip under the limit.
 */
/* 102 means the request is still being answered. */
export async function claimRate(
  r: { id: string; keyId: string; ownerId: string; orgId: string | null; environment: ApiEnvironment; method: string; endpoint: string },
  perMinute: number
): Promise<{ allowed: boolean; before: number }> {
  const sql = db();
  const [, before, added] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`api-rate:${r.keyId}`}, 0))`,
    sql`SELECT count(*)::int AS n FROM api_requests WHERE key_id = ${r.keyId} AND created_at > now() - interval '60 seconds'`,
    sql`INSERT INTO api_requests (id, key_id, owner_id, org_id, environment, method, endpoint, status_code, duration_ms)
        SELECT ${r.id}, ${r.keyId}, ${r.ownerId}, ${r.orgId}, ${r.environment}, ${r.method}, ${r.endpoint}, 102, 0
        WHERE (SELECT count(*) FROM api_requests WHERE key_id = ${r.keyId} AND created_at > now() - interval '60 seconds') < ${perMinute}
        RETURNING id`,
  ]);
  return { allowed: added.length > 0, before: Number(before[0].n) };
}

/** Takes one unit of the monthly quota before the work starts. The final log line gives it back if nothing was accepted. */
export async function claimQuota(requestId: string, ownerId: string, env: ApiEnvironment, quota: number): Promise<{ allowed: boolean; used: number }> {
  const sql = db();
  const [, taken, used] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`api-quota:${ownerId}:${env}`}, 0))`,
    sql`UPDATE api_requests SET billable = true
        WHERE id = ${requestId} AND (
          SELECT count(*) FROM api_requests
          WHERE owner_id = ${ownerId} AND environment = ${env} AND billable AND created_at >= (SELECT starts_at FROM usage_window(${ownerId}))) < ${quota}
        RETURNING id`,
    sql`SELECT count(*)::int AS n FROM api_requests
        WHERE owner_id = ${ownerId} AND environment = ${env} AND billable AND created_at >= (SELECT starts_at FROM usage_window(${ownerId}))`,
  ]);
  return { allowed: taken.length > 0, used: Number(used[0].n) };
}

/* --------------------------------------------------------------- Envelope */

export const ERROR_STATUS = {
  INVALID_API_KEY: 401,
  API_KEY_REVOKED: 401,
  API_KEY_EXPIRED: 401,
  ACCOUNT_SUSPENDED: 403,
  API_ACCESS_SUSPENDED: 403,
  DEVELOPER_NOT_VERIFIED: 403,
  INSUFFICIENT_PERMISSIONS: 403,
  RATE_LIMIT_EXCEEDED: 429,
  QUOTA_EXCEEDED: 429,
  INVALID_REQUEST: 400,
  UNSUPPORTED_FILE_TYPE: 415,
  FILE_TOO_LARGE: 413,
  QR_NOT_FOUND: 422,
  VERIFICATION_NOT_FOUND: 404,
  WEBHOOK_NOT_FOUND: 404,
  NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  LIMIT_REACHED: 409,
  SERVICE_MAINTENANCE: 503,
  PROVIDER_UNAVAILABLE: 503,
  INTERNAL_SERVER_ERROR: 500,
} as const;
export type ApiErrorCode = keyof typeof ERROR_STATUS;

export class ApiError extends Error {
  constructor(readonly code: ApiErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
  }
  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

export function newRequestId(): string {
  return `req_${crypto.randomBytes(12).toString('hex')}`;
}
export function newVerificationId(): string {
  return `ver_${crypto.randomBytes(12).toString('hex')}`;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/* ------------------------------------------------------------ Idempotency */

export type IdempotencyClaim =
  | { kind: 'new' }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'conflict'; reason: 'different_request' | 'in_progress' };

export async function claimIdempotency(keyId: string, idemKey: string, requestHash: string): Promise<IdempotencyClaim> {
  const sql = db();
  const inserted = await sql`
    INSERT INTO api_idempotency (key_id, idempotency_key, request_hash) VALUES (${keyId}, ${idemKey}, ${requestHash})
    ON CONFLICT (key_id, idempotency_key) DO NOTHING RETURNING 1`;
  if (inserted.length) return { kind: 'new' };
  const [row] = await sql`
    SELECT request_hash, status_code, response_body, created_at FROM api_idempotency
    WHERE key_id = ${keyId} AND idempotency_key = ${idemKey}`;
  if (!row) return { kind: 'new' };
  // Expired keys (older than 24 h) are reusable.
  if (new Date(String(row.created_at)).getTime() < Date.now() - 24 * 3600_000) {
    await sql`UPDATE api_idempotency SET request_hash = ${requestHash}, status_code = NULL, response_body = NULL, created_at = now()
              WHERE key_id = ${keyId} AND idempotency_key = ${idemKey}`;
    return { kind: 'new' };
  }
  if (row.request_hash !== requestHash) return { kind: 'conflict', reason: 'different_request' };
  if (row.status_code === null) return { kind: 'conflict', reason: 'in_progress' };
  return { kind: 'replay', status: Number(row.status_code), body: row.response_body };
}

export async function storeIdempotency(keyId: string, idemKey: string, status: number, body: unknown): Promise<void> {
  const sql = db();
  await sql`UPDATE api_idempotency SET status_code = ${status}, response_body = ${JSON.stringify(body)}::jsonb
            WHERE key_id = ${keyId} AND idempotency_key = ${idemKey}`;
}

/** Server errors release the key so the client can retry. */
export async function releaseIdempotency(keyId: string, idemKey: string): Promise<void> {
  const sql = db();
  await sql`DELETE FROM api_idempotency WHERE key_id = ${keyId} AND idempotency_key = ${idemKey} AND status_code IS NULL`;
}
