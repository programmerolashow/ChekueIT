import type { ApplicationForm, ApplicationStatus, DocumentKind, MyApplications, OrgApplication } from '../shared/orgApplication';
import { adminApi, adminSession } from './adminApi';
import { getAuthToken } from './auth';
import { api } from './storageService';

const BASE = '/organization-application';

export async function toBase64(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('The file could not be read.'));
    r.readAsDataURL(file);
  });
  return url.slice(url.indexOf(',') + 1);
}

/** Files need the sign-in token, so they are fetched and saved from memory. */
export async function download(path: string, name: string, headers: Record<string, string> = {}): Promise<void> {
  const token = await getAuthToken();
  const res = await fetch(path, { headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!res.ok) throw new Error('The file could not be opened.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const downloadAsAdmin = (path: string, name: string) => download(path, name, { 'X-Admin-Session': adminSession.get() ?? '' });

export const orgApplicationApi = {
  mine: () => api<MyApplications>(BASE),
  saveDraft: (form: ApplicationForm) => api<MyApplications>(`${BASE}/draft`, { method: 'PUT', body: form }),
  submit: (form: ApplicationForm) => api<MyApplications>(`${BASE}/submit`, { method: 'POST', body: form }),
  withdraw: () => api<MyApplications>(`${BASE}/withdraw`, { method: 'POST' }),
  upload: async (kind: DocumentKind, file: File) => api<MyApplications>(`${BASE}/documents`, { method: 'POST', body: { kind, name: file.name, base64: await toBase64(file) } }),
  removeDocument: (id: string) => api<MyApplications>(`${BASE}/documents/${id}`, { method: 'DELETE' }),
  openDocument: (id: string, name: string) => download(`/api/data${BASE}/documents/${id}`, name),
};

export interface OrgRequestRow {
  id: string; reference: string; status: ApplicationStatus; category: string; legalName: string; fullName: string; applicantEmail: string;
  country: string; region: string | null; submittedAtIso: string; updatedAtIso: string;
}
export interface OrgRequest extends Omit<OrgApplication, 'history'> {
  userId: string; applicantEmail: string; accountCreatedAtIso: string; accountSuspended: boolean; reviewedBy: string | null;
  history: Array<{ status: ApplicationStatus; message: string | null; atIso: string; byAdmin: boolean; actorEmail: string | null }>;
  notes: Array<{ id: string; note: string; author: string | null; createdAtIso: string }>;
}
export type RequestDecision = 'start_review' | 'request_info' | 'approve' | 'reject';

export const adminOrgRequestApi = {
  list: (q: Record<string, string | number>) =>
    adminApi<{ requests: OrgRequestRow[]; total: number; limit: number; offset: number }>(
      `/organization-requests?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)]))}`,
    ),
  get: (id: string) => adminApi<{ request: OrgRequest }>(`/organization-requests/${id}`),
  decide: (id: string, body: { decision: RequestDecision; version: number; message?: string; verified?: boolean }) =>
    adminApi<{ request: OrgRequest }>(`/organization-requests/${id}/decision`, { method: 'POST', body }),
  note: (id: string, note: string) => adminApi<{ request: OrgRequest }>(`/organization-requests/${id}/notes`, { method: 'POST', body: { note } }),
  openDocument: (id: string, doc: string, name: string) => downloadAsAdmin(`/api/admin/organization-requests/${id}/documents/${doc}`, name),
};
