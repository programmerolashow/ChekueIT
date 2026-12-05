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
  keyPrefix: string;
  environment: ApiEnvironment;
  scopes: string[];
  status: 'active' | 'revoked';
  usageCount: number;
  requests30d?: number;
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
  keys: () => call<{ keys: DevApiKey[]; scopes: ScopeInfo[] }>('/api-keys'),
  createKey: (body: { name: string; environment: ApiEnvironment; scopes: string[]; expiresInDays?: number | null; appName?: string; orgId?: string }) =>
    call<{ record: DevApiKey; rawSecret: string }>('/api-keys', { method: 'POST', body }),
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
