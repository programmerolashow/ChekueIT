/** Client for the organisation workspace (/api/data/org/*). Roles are enforced by the server. */
import type { LinkCounts } from '../shared/linkBatch';
import type { SecurityOverview as OrgSecurity } from '../server/orgSecurity';
import { getAuthToken } from './auth';
import type { RiskClassification, UnifiedVerificationRecord, VerificationStatus, VerificationType } from '../types/security';

export type OrgRole = 'owner' | 'analyst' | 'viewer';
export type OrgStatus = 'pending' | 'under_review' | 'info_requested' | 'verified' | 'rejected' | 'suspended' | 'revoked';

export interface Org {
  id: string;
  name: string;
  displayName?: string;
  officialDomain?: string | null;
  sector: string;
  accountCategory: 'business' | 'institution';
  verificationStatus: OrgStatus;
  website?: string;
  contactEmail?: string;
  reviewReason?: string;
  region?: string;
  address?: string;
  registrationNumber?: string;
  /** Anyone can check a reference number on the public page. */
  publicCheck?: boolean;
  /** The logo the public sees, and one that waits for ChekueIT. */
  logoId?: string;
  logoWaitingId?: string;
  logoWaitingSinceIso?: string;
  logoRefusedReason?: string;
  description?: string;
  /** Set while the proof fits the present official domain. */
  websiteProvedAtIso?: string;
  /** Waiting for ChekueIT to decide on lifting the suspension. */
  reinstatementRequestedAtIso?: string;
  createdAtIso: string;
  role: OrgRole;
}

export interface OrgActivity { id: string; actorEmail: string; action: string; details: string; createdAtIso: string }

export type { OrgSecurity };

export interface OrgHome {
  organization: Org;
  counts: {
    activeRecords: number; revokedRecords: number; members: number; pendingInvites: number; profiles: number; liveProfiles: number;
    signingKeys: number; documentChecks30d: number; linkBatches: number;
  };
  recent: OrgActivity[];
}

export interface OrgTeam {
  role: OrgRole;
  myUserId: string;
  limit: number;
  members: Array<{ userId: string; email: string; name: string | null; role: OrgRole; addedAtIso: string; sharesChecks: boolean; pausedAtIso: string | null; checksUsed: number | null }>;
  /** The open offer to hand the organisation over. */
  transfer: { toUserId: string; expiresAtIso: string } | null;
  checks: { shared: boolean; planName: string; used: number; limit: number | null; resetsAtIso: string };
  invites: Array<{ id: string; email: string; role: OrgRole; createdAtIso: string; expiresAtIso: string }>;
}

export interface MyInvite { id: string; role: OrgRole; organizationName: string; organizationVerified: boolean; invitedBy: string | null; expiresAtIso: string }

export interface QrCodeRow {
  id: string; kind: 'link' | 'signed'; reference: string; kid: string | null; createdAtIso: string; createdBy: string | null; withdrawnAtIso: string | null; withdrawReason: string | null;
}
export interface WebsiteProof { domain: string | null; recordName: string | null; recordValue: string | null; provedAtIso: string | null }

export interface IssuedRecord {
  id: string;
  orgId: string;
  referenceNumber: string;
  sha256Hash: string;
  documentCategory: string;
  recipientName: string;
  issuedDate: string;
  status: 'active' | 'revoked';
  createdAtIso: string;
  createdBy: string | null;
  revokedAtIso: string | null;
  revokeReason: string | null;
}
export interface RecordInput { referenceNumber: string; sha256Hash: string; documentCategory: string; recipientName: string; issuedDate: string }
export interface ImportResult { status: 'added' | 'duplicate' | 'invalid'; error?: string; id?: string }

export interface SharedCheck {
  id: string; referenceId: string; type: VerificationType; title: string; riskScore: number; riskClassification: RiskClassification;
  verificationStatus: VerificationStatus; checkedBy: string; createdAtIso: string;
}

export interface LinkBatch { id: string; name: string; createdBy: string | null; mine: boolean; createdAtIso: string; counts: LinkCounts }
export interface LinkBatchItem {
  position: number; url: string; status: 'queued' | 'done' | 'failed'; verificationStatus: VerificationStatus | null; riskScore: number | null;
  riskClassification: RiskClassification | null; error: string | null;
}

export class OrgApiError extends Error {
  constructor(message: string, public field?: string, public code?: string) {
    super(message);
  }
}

async function request(path: string, method: string, body?: unknown): Promise<Response> {
  const token = await getAuthToken();
  if (!token) throw new OrgApiError('Your session has expired. Please sign in again.');
  const res = await fetch(`/api/data${path}`, {
    method,
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: string; field?: string; code?: string };
    throw new OrgApiError(d.error || `Request failed (HTTP ${res.status}).`, d.field, d.code);
  }
  return res;
}
const call = async <T,>(path: string, method = 'GET', body?: unknown) => (await (await request(path, method, body)).json()) as T;
const base = (orgId: string) => `/org/${encodeURIComponent(orgId)}`;
const query = (q: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
  return p.size ? `?${p}` : '';
};

export interface RecordFilter { q?: string; status?: string; category?: string }

export const orgApi = {
  mine: () => call<{ organizations: Org[] }>('/organizations').then((d) => d.organizations),
  /** Organisations that are open to me, and teams that paused my access. */
  all: () => call<{ organizations: Org[]; paused: Array<{ id: string; name: string }> }>('/organizations'),
  create: (b: { name: string; officialDomain: string; sector: string; orgType: string; website?: string; contactEmail?: string }) =>
    call<{ organization: Org }>('/organizations', 'POST', b).then((d) => d.organization),
  invites: () => call<{ invites: MyInvite[] }>('/org/invites').then((d) => d.invites),
  answerInvite: (id: string, answer: 'accept' | 'decline') => call<{ orgId: string }>(`/org/invites/${id}/${answer}`, 'POST'),
  home: (o: string) => call<OrgHome>(`${base(o)}/home`),
  team: (o: string) => call<OrgTeam>(`${base(o)}/team`),
  invite: (o: string, b: { email: string; role: string }) => call<{ id: string; emailSent: boolean }>(`${base(o)}/invites`, 'POST', b),
  cancelInvite: (o: string, id: string) => call(`${base(o)}/invites/${id}`, 'DELETE'),
  setRole: (o: string, uid: string, role: string) => call(`${base(o)}/members/${encodeURIComponent(uid)}`, 'PATCH', { role }),
  setPaused: (o: string, uid: string, paused: boolean) => call(`${base(o)}/members/${encodeURIComponent(uid)}`, 'PATCH', { paused }),
  offerTransfer: (o: string, b: { userId: string; confirmName: string }) => call(`${base(o)}/transfer`, 'POST', b),
  withdrawTransfer: (o: string) => call(`${base(o)}/transfer`, 'DELETE'),
  answerTransfer: (o: string, answer: 'accept' | 'decline') => call(`${base(o)}/transfer/${answer}`, 'POST'),
  removeMember: (o: string, uid: string) => call(`${base(o)}/members/${encodeURIComponent(uid)}`, 'DELETE'),
  settings: (o: string) => call<{ organization: Org; lockedFields: string[]; canReply: boolean; canAskReinstatement: boolean; replies: Array<{ id: string; message: string; createdAtIso: string }> }>(`${base(o)}/settings`),
  saveSettings: (o: string, b: Record<string, string>) => call<{ organization: Org }>(`${base(o)}/settings`, 'PATCH', b),
  setPublicCheck: (o: string, enabled: boolean) => call(`${base(o)}/public-check`, 'PUT', { enabled }),
  replyToReviewer: (o: string, message: string) => call(`${base(o)}/review-reply`, 'POST', { message }),
  codes: (o: string, f: { q: string; kind: string; status: string; page: number }) => call<{ codes: QrCodeRow[]; total: number; pageSize: number }>(`${base(o)}/codes?${new URLSearchParams({ q: f.q, kind: f.kind, status: f.status, page: String(f.page) })}`),
  saveCodes: (o: string, b: { kind: 'link' | 'signed'; kid?: string; codes: Array<{ reference: string; fingerprint?: string }> }) => call(`${base(o)}/codes`, 'POST', b),
  withdrawCode: (o: string, id: string, b: { withdrawn: boolean; reason?: string }) => call(`${base(o)}/codes/${encodeURIComponent(id)}`, 'PATCH', b),
  sendLogo: (o: string, base64: string) => call<{ ok: true }>(`${base(o)}/logo`, 'PUT', { base64 }),
  removeLogo: (o: string) => call<{ ok: true }>(`${base(o)}/logo`, 'DELETE'),
  logoPath: (o: string, which: 'live' | 'waiting', id: string) => `/api/data${base(o)}/logo/${which}?v=${id}`,
  websiteProof: (o: string) => call<WebsiteProof>(`${base(o)}/website-proof`),
  checkWebsite: (o: string) => call<WebsiteProof>(`${base(o)}/website-proof`, 'POST'),
  askReinstatement: (o: string, message: string) => call(`${base(o)}/reinstatement`, 'POST', { message }),
  activity: (o: string, page: number) => call<{ items: OrgActivity[]; total: number; pageSize: number; shownDays: number | null }>(`${base(o)}/activity${query({ page })}`),
  security: (o: string, from: string, to: string) => call<OrgSecurity>(`${base(o)}/security${query({ from, to })}`),
  checks: (o: string, q: { page: number; type?: string }) => call<{ sharing: boolean | null; total: number; pageSize: number; checks: SharedCheck[] }>(`${base(o)}/checks${query(q)}`),
  check: (o: string, id: string) => call<{ verification: UnifiedVerificationRecord }>(`${base(o)}/checks/${id}`).then((d) => d.verification),
  setSharing: (o: string, enabled: boolean) => call(`${base(o)}/sharing`, 'PUT', { enabled }),
  records: (o: string, q: RecordFilter & { page: number }) =>
    call<{ role: OrgRole; verificationStatus: OrgStatus; records: IssuedRecord[]; total: number; pageSize: number; categories: string[] }>(`${base(o)}/records${query({ ...q })}`),
  record: (o: string, id: string) => call<{ role: OrgRole; record: IssuedRecord; history: OrgActivity[] }>(`${base(o)}/records/${encodeURIComponent(id)}`),
  addRecord: (o: string, r: RecordInput) => call<{ id: string }>(`${base(o)}/records`, 'POST', r),
  importRecords: (o: string, rows: RecordInput[]) => call<{ added: number; results: ImportResult[] }>(`${base(o)}/records/import`, 'POST', { rows }),
  setRecordStatus: (o: string, id: string, status: 'active' | 'revoked', reason: string) => call(`${base(o)}/records/${encodeURIComponent(id)}`, 'PATCH', { status, reason }),
  exportRecords: async (o: string, q: RecordFilter) => {
    const res = await request(`${base(o)}/records.csv${query({ ...q })}`, 'GET');
    return { blob: await res.blob(), total: Number(res.headers.get('X-Total-Count') ?? 0) };
  },
  batches: (o: string) => call<{ role: OrgRole; limit: number; batches: LinkBatch[] }>(`${base(o)}/batches`),
  batch: (o: string, id: string) => call<{ batch: Pick<LinkBatch, 'id' | 'name' | 'createdBy' | 'mine' | 'createdAtIso'>; items: LinkBatchItem[] }>(`${base(o)}/batches/${id}`),
  createBatch: (o: string, b: { name: string; urls: string[] }) => call<{ id: string }>(`${base(o)}/batches`, 'POST', b),
  finishItem: (o: string, id: string, position: number, b: { verificationId?: string; error?: string }) => call(`${base(o)}/batches/${id}/items/${position}`, 'PATCH', b),
};

export const orgError = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
