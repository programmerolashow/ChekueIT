import type { DevTicket, DevTicketRow, MyComplaint, MyComplaintRow, StaffComplaint, StaffComplaintRow, StaffPerson } from '../shared/complaints';
import { adminApi } from './adminApi';
import { download, downloadAsAdmin, toBase64 } from './orgApplicationApi';
import { api } from './storageService';

const BASE = '/complaints';
type One = { complaint: MyComplaint };

export const complaintsApi = {
  list: () => api<{ complaints: MyComplaintRow[] }>(BASE),
  get: (id: string) => api<One>(`${BASE}/${id}`),
  submit: (body: { category: string; feature: string; priority: string; subject: string; description: string }) => api<One>(BASE, { method: 'POST', body }),
  reply: (id: string, message: string) => api<One>(`${BASE}/${id}/messages`, { method: 'POST', body: { message } }),
  upload: async (id: string, file: File) => api<One>(`${BASE}/${id}/files`, { method: 'POST', body: { name: file.name, base64: await toBase64(file) } }),
  confirm: (id: string) => api<One>(`${BASE}/${id}/confirm`, { method: 'POST' }),
  reopen: (id: string, message: string) => api<One>(`${BASE}/${id}/reopen`, { method: 'POST', body: { message } }),
  open: (id: string, file: { id: string; name: string }) => download(`/api/data${BASE}/${id}/files/${file.id}`, file.name),
};

export interface ComplaintCounts { new: number; open: number; awaiting_user: number; escalated: number; testing: number; resolved: number; needsReply: number; urgent: number }
type Staff = { complaint: StaffComplaint };
const query = (q: Record<string, string | number>) => new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)]));
const post = <T,>(path: string, body: unknown = {}) => adminApi<T>(path, { method: 'POST', body });

export const staffComplaintsApi = {
  list: (q: Record<string, string | number>) => adminApi<{ complaints: StaffComplaintRow[]; total: number; limit: number; offset: number; counts: ComplaintCounts }>(`${BASE}?${query(q)}`),
  responseTimes: (days: string) => adminApi<{ received: number; answered: number; answeredWithinDay: number; resolved: number; unanswered: number; firstReplyMinutes: number | null; resolutionMinutes: number | null; oldestUnansweredMinutes: number | null }>(`${BASE}/response-times?days=${days}`),
  people: () => adminApi<{ people: StaffPerson[] }>(`${BASE}/people`),
  get: (id: string) => adminApi<Staff>(`${BASE}/${id}`),
  message: (id: string, message: string, ask: boolean) => post<Staff>(`${BASE}/${id}/messages`, { message, ask }),
  note: (id: string, kind: 'support' | 'developer', note: string) => post<Staff>(`${BASE}/${id}/notes`, { kind, note }),
  action: (id: string, action: string, body: { message?: string; tested?: boolean } = {}) => post<Staff>(`${BASE}/${id}/action`, { action, ...body }),
  update: (id: string, body: { priority?: string; category?: string; tags?: string[] }) => adminApi<Staff>(`${BASE}/${id}`, { method: 'PATCH', body }),
  assign: (id: string, to: string | null) => post<Staff>(`${BASE}/${id}/assign`, { to }),
  escalate: (id: string, body: Record<string, unknown>) => post<Staff>(`${BASE}/${id}/escalate`, body),
  recall: (id: string, note: string) => post<Staff>(`${BASE}/${id}/recall`, { note }),
  upload: async (id: string, file: File, visibleToCustomer: boolean) => post<Staff>(`${BASE}/${id}/files`, { name: file.name, base64: await toBase64(file), visibleToCustomer }),
  open: (id: string, file: { id: string; name: string }) => downloadAsAdmin(`/api/admin${BASE}/${id}/files/${file.id}`, file.name),
};

const DEV = '/developer-queue';
type Ticket = { ticket: DevTicket };
export const developerQueueApi = {
  list: (q: Record<string, string | number>) => adminApi<{ tickets: DevTicketRow[]; total: number; limit: number; offset: number; counts: { open: number; returned: number } }>(`${DEV}?${query(q)}`),
  get: (id: string) => adminApi<Ticket>(`${DEV}/${id}`),
  accept: (id: string) => post<Ticket>(`${DEV}/${id}/accept`),
  progress: (id: string, body: { status: string; fixSummary?: string; deployment?: string }) => post<Ticket>(`${DEV}/${id}/progress`, body),
  note: (id: string, note: string, ask: boolean) => post<Ticket>(`${DEV}/${id}/notes`, { note, ask }),
  giveBack: (id: string, note: string) => post<Ticket>(`${DEV}/${id}/return`, { note }),
};
