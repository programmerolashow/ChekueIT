/**
 * Developer dashboard client: API keys, usage, request log and webhooks.
 * Everything goes through /api/data/* with the Neon Auth token; the server
 * enforces ownership. API key secrets and webhook signing secrets are only
 * returned once, at creation, and are never stored in the browser.
 */
import { getAuthToken } from './auth';

export type ApiEnvironment = 'test' | 'live';

export interface DevApiKey {
  id: string;
  ownerUid: string;
  ownerEmail?: string;
  orgId?: string;
  name: string;
  appName: string | null;
  description: string | null;
  keyPrefix: string;
  environment: ApiEnvironment;
  scopes: string[];
  status: 'active' | 'revoked';
  usageCount: number;
  requests30d?: number;
  /** Countries the key was used from, latest first. */
  places?: Array<{ country: string; lastIp: string | null; lastSeenAtIso: string; requests: number }>;
  expiresAtIso: string | null;
  revokedAtIso: string | null;
  rotatedFrom: string | null;
  createdAtIso: string;
  lastUsedAtIso: string | null;
}

export interface ScopeInfo {
  id: string;
  description: string;
}

export interface DevPlan {
  id: string;
  name: string;
  liveMonthlyQuota: number;
  testMonthlyQuota: number;
  ratePerMinute: number;
  maxUploadMb: number;
  maxKeys: number;
  maxWebhooks: number;
}

export interface DevRequest {
  id: string;
  method: string;
  endpoint: string;
  statusCode: number;
  errorCode: string | null;
  durationMs: number | null;
  verificationId: string | null;
  keyPrefix: string | null;
  createdAtIso: string;
}

export interface DevOverview {
  environment: ApiEnvironment;
  plan: DevPlan;
  period: { start: string; end: string };
  quota: { limit: number; used: number; remaining: number };
  totals: { requests: number; succeeded: number; failed: number; billable: number; avg_ms: number };
  byEndpoint: Array<{ endpoint: string; requests: number; avg_ms: number }>;
  errors: Array<{ code: string; n: number }>;
  daily: Array<{ day: string; requests: number; failed: number }>;
  recent: DevRequest[];
  webhooks: { succeeded: number; failed: number; pending: number };
  activeKeys: number;
}

export interface DevWebhook {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  environment: ApiEnvironment;
  status: 'active' | 'disabled';
  disabledReason: string | null;
  secretPrefix: string;
  /** While the secret before this one still works. */
  oldSecretUntilIso: string | null;
  createdAtIso: string;
}

export interface DevDelivery {
  id: string;
  endpointId: string;
  event: string;
  status: 'pending' | 'succeeded' | 'failed';
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  lastDurationMs: number | null;
  nextAttemptAtIso: string | null;
  createdAtIso: string;
  deliveredAtIso: string | null;
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getAuthToken();
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/data${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
  return data;
}

export const developerApi = {
  keys: () => call<{ keys: DevApiKey[]; scopes: ScopeInfo[]; termsAccepted: boolean }>('/api-keys'),
  createKey: (body: { name: string; environment: ApiEnvironment; scopes: string[]; expiresInDays?: number | null; appName?: string; description?: string; orgId?: string; acceptTerms?: boolean }) =>
    call<{ record: DevApiKey; rawSecret: string }>('/api-keys', { method: 'POST', body }),
  editKey: (id: string, body: { name: string; description: string }) => call<{ record: DevApiKey }>(`/api-keys/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  rotateKey: (id: string) => call<{ record: DevApiKey; rawSecret: string }>(`/api-keys/${encodeURIComponent(id)}/rotate`, { method: 'POST' }),
  revokeKey: (id: string) => call<{ ok: true }>(`/api-keys/${encodeURIComponent(id)}/revoke`, { method: 'POST' }),
  overview: (env: ApiEnvironment) => call<DevOverview>(`/developer/overview?environment=${env}`),
  webhooks: () => call<{ endpoints: DevWebhook[]; deliveries: DevDelivery[]; events: ScopeInfo[] }>('/developer/webhooks'),
  createWebhook: (body: { url: string; events: string[]; environment: ApiEnvironment; description?: string }) =>
    call<{ endpoint: DevWebhook; secret: string }>('/developer/webhooks', { method: 'POST', body }),
  setWebhookEnabled: (id: string, enabled: boolean) =>
    call<{ endpoint: DevWebhook }>(`/developer/webhooks/${encodeURIComponent(id)}/${enabled ? 'enable' : 'disable'}`, { method: 'POST' }),
  deleteWebhook: (id: string) => call<{ ok: true }>(`/developer/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testWebhook: (id: string) =>
    call<{ deliveryId: string; status: string; responseStatus: number | null }>(`/developer/webhooks/${encodeURIComponent(id)}/test`, { method: 'POST' }),
  retryDelivery: (id: string) =>
    call<{ status: string; responseStatus: number | null }>(`/developer/deliveries/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
};

// ─── Identity (GitHub / GitLab) ──────────────────────────────────────────────

export type IdentityProvider = 'github' | 'gitlab';
export type IdentityStatus = 'not_started' | 'pending' | 'verified' | 'failed' | 'disconnected' | 'requires_reverification';
export interface DevIdentity {
  status: IdentityStatus;
  primaryProvider: IdentityProvider | null;
  connections: Array<{ provider: IdentityProvider; instance: string; username: string; displayName: string | null; avatarUrl: string | null; profileUrl: string | null; verifiedAtIso: string }>;
  /** May create keys and webhooks. The server checks again on every request. */
  allowed: boolean;
  /** Providers that are set up on this server. */
  available: IdentityProvider[];
}
export const developerIdentity = {
  get: () => call<DevIdentity>('/developer/identity'),
  /** The address at GitHub or GitLab to go to. */
  connect: (provider: IdentityProvider) => call<{ url: string }>('/developer/identity/connect', { method: 'POST', body: { provider } }),
  disconnect: (provider: IdentityProvider) => call<DevIdentity>('/developer/identity/disconnect', { method: 'POST', body: { provider, confirm: true } }),
};

// ─── Details ────────────────────────────────────────────────────────────────

export interface DevRequestRow extends DevRequest { keyName: string | null; billable: boolean; environment: ApiEnvironment }
export interface DevVerification {
  id: string;
  type: 'url' | 'qr' | 'document' | 'issuer_document';
  status: 'queued' | 'processing' | 'completed' | 'failed';
  environment: ApiEnvironment;
  input: Record<string, unknown>;
  verdict: string | null;
  riskScore: number | null;
  errorCode: string | null;
  keyPrefix: string | null;
  createdAtIso: string;
  completedAtIso: string | null;
}
export interface DevAlerts { quotaApp: boolean; quotaEmail: boolean; webhookApp: boolean; webhookEmail: boolean }

const params = (q: Record<string, string | number>) => new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)])).toString();
const at = (path: string, id: string) => `/developer/${path}/${encodeURIComponent(id)}`;

/** '' means no limit. Dates are days in UTC, both included. */
export interface LogFilters { key: string; endpoint: string; from: string; to: string }
export interface DevAnalytics {
  from: string;
  to: string;
  totals: { requests: number; failed: number; limited: number; p50: number | null; p95: number | null; p99: number | null };
  daily: Array<{ day: string; requests: number; failed: number }>;
  byEndpoint: Array<{ endpoint: string; requests: number; failed: number; p95: number | null }>;
  byKey: Array<{ keyId: string | null; name: string | null; requests: number; failed: number; p95: number | null }>;
  errors: Array<{ code: string; n: number }>;
  /** Every endpoint used in the period, for the filter. */
  endpoints: string[];
}
export interface DevAttempt { attempt: number; statusCode: number | null; error: string | null; durationMs: number; atIso: string }
export type ChecklistStep = 'identity' | 'profile' | 'terms' | 'key' | 'request' | 'webhook' | 'live';

export const developerDetails = {
  checklist: () => call<{ steps: Record<ChecklistStep, boolean> }>('/developer/checklist').then((d) => d.steps),
  analytics: (q: LogFilters & { environment: ApiEnvironment; result: string }) => call<DevAnalytics>(`/developer/analytics?${params({ ...q })}`),
  requests: (q: LogFilters & { environment: ApiEnvironment; result: string; q: string; page: number }) => call<{ requests: DevRequestRow[]; hasMore: boolean }>(`/developer/requests?${params({ ...q })}`),
  request: (id: string) => call<{ request: DevRequestRow; verification: DevVerification | null }>(at('requests', id)),
  verifications: (q: { environment: ApiEnvironment; type: string; status: string; q: string; page: number }) =>
    call<{ verifications: DevVerification[]; hasMore: boolean }>(`/developer/verifications?${params(q)}`),
  verification: (id: string) =>
    call<{ verification: DevVerification & { metadata: Record<string, string>; result: unknown; errorMessage: string | null }; requests: DevRequestRow[] }>(at('verifications', id)),
  webhook: (id: string, page: number) => call<{ endpoint: DevWebhook; deliveries: DevDelivery[]; hasMore: boolean; events: ScopeInfo[] }>(`${at('webhooks', id)}?page=${page}`),
  updateWebhook: (id: string, body: { url: string; description: string; events: string[] }) => call<{ endpoint: DevWebhook }>(at('webhooks', id), { method: 'PATCH', body }),
  rollSecret: (id: string, overlap: boolean) => call<{ endpoint: DevWebhook; secret: string }>(`${at('webhooks', id)}/roll-secret`, { method: 'POST', body: { overlap } }),
  delivery: (id: string) => call<{ delivery: DevDelivery; payload: unknown; attempts: DevAttempt[] }>(at('deliveries', id)),
  alerts: () => call<{ alerts: DevAlerts }>('/developer/alerts').then((d) => d.alerts),
  saveAlerts: (body: DevAlerts) => call<{ alerts: DevAlerts }>('/developer/alerts', { method: 'PUT', body }).then((d) => d.alerts),
};
