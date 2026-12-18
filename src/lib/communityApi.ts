/** Client for community reporting (/api/data/community, /api/community, /api/admin/community). */
import { getAuthToken } from './auth';
import { adminApi, adminSession } from './adminApi';
import type { AdminCommunityReport, CommunityDashboard, MyCommunityReport } from '../types/community';

export class CommunityApiError extends Error {
  constructor(message: string, readonly status: number, readonly existingId?: string) {
    super(message);
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const token = init.auth === false ? null : await getAuthToken();
  if (init.auth !== false && !token) throw new CommunityApiError('Sign in to continue.', 401);
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; existingId?: string };
  if (!res.ok) throw new CommunityApiError(data.error || `Request failed (HTTP ${res.status}).`, res.status, data.existingId);
  return data;
}

export interface NewReport {
  category: string;
  subjectKind?: string;
  subject?: string;
  description: string;
  evidenceText?: string;
  visibility: 'public' | 'private';
  files: Array<{ base64: string }>;
}

export const communityApi = {
  submit: (r: NewReport) => call<{ report: { id: string }; message: string; indicator: { status: string; reporters: number } | null }>('/api/data/community/reports', { method: 'POST', body: r }),
  mine: () => call<{ reports: MyCommunityReport[] }>('/api/data/community/reports'),
  dashboard: () => call<CommunityDashboard>('/api/community/dashboard', { auth: false }),
  /** Evidence needs the bearer token, so it is fetched and shown as an object URL. */
  async evidenceUrl(reportId: string, n: number, asAdmin = false): Promise<string> {
    const token = await getAuthToken();
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    if (asAdmin) {
      const unlock = adminSession.get();
      if (unlock) headers['X-Admin-Session'] = unlock;
    }
    const path = asAdmin ? `/api/admin/community/reports/${reportId}/evidence/${n}` : `/api/data/community/reports/${reportId}/evidence/${n}`;
    const res = await fetch(path, { headers });
    if (!res.ok) throw new CommunityApiError('The screenshot could not be loaded.', res.status);
    return URL.createObjectURL(await res.blob());
  },
};

export const adminCommunityApi = {
  list: (status?: string) =>
    adminApi<{ reports: AdminCommunityReport[]; counts: { submitted: number; escalated: number; needs_info: number } }>(
      `/community/reports${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),
  reviewReport: (id: string, body: { decision: string; reason: string; publicSummary?: string; noteToReporter?: string; duplicateOf?: string }) =>
    adminApi<{ ok: true; status: string }>(`/community/reports/${id}/review`, { method: 'POST', body }),
  reviewIndicator: (id: string, decision: 'confirm' | 'reject' | 'reopen', reason: string) =>
    adminApi<{ ok: true; status: string }>(`/community/indicators/${id}/review`, { method: 'POST', body: { decision, reason } }),
  ban: (userId: string, reason: string) => adminApi<{ ok: true }>('/community/bans', { method: 'POST', body: { userId, reason } }),
  unban: (userId: string, reason: string) => adminApi<{ ok: true }>(`/community/bans/${userId}`, { method: 'DELETE', body: { reason } }),
};
