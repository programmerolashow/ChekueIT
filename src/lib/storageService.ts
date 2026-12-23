import type { OnboardingSubmission } from '../shared/onboarding';
import type {
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
  UserRole,
  VerificationType,
} from '../types/security';
import { getAuthToken, getGoogleAccessToken, type AppUser } from './auth';
import type { AdminRole } from './adminApi';

const GUEST_STORAGE_KEY = 'chekueit_guest_verifications_v1';

export interface UserProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  role: 'user' | 'business' | 'admin';
  /** Administrative role (server-derived); null for ordinary users. */
  adminRole?: AdminRole | null;
  /** Permissions for adminRole, used only to shape the UI; the server enforces them. */
  permissions?: string[];
  /** Account features (server-computed): verify, history, developer, organization, admin. UI shaping only. */
  features?: string[];
  /** True when the user (or an admin) turned on developer tools. */
  developerEnabled?: boolean;
  /** personal | developer | business | institution; null until onboarding is done. */
  accountType?: string | null;
  /** Server-decided onboarding state; `required` is false for ADMIN / SUPER_ADMIN. */
  onboarding?: {
    required: boolean;
    completedAtIso: string | null;
    suggestedType: 'developer' | 'business' | 'institution' | null;
    prefill: { firstName: string; lastName: string; country: string | null; region: string | null; phone: string | null };
    /** This sign-in needs a phone number before the app opens. */
    phoneRequired: boolean;
    /** Google can be asked for the number first. */
    phoneFromGoogle: boolean;
  };
  orgId?: string;
  retentionDays: number;
}

export interface OrganizationDoc {
  id: string;
  name: string;
  officialDomain: string;
  sector: string;
  orgType?: string;
  /** Records only confirm documents once ChekueIT has verified the organisation. */
  verificationStatus?: 'pending' | 'under_review' | 'info_requested' | 'verified' | 'rejected' | 'suspended' | 'revoked';
  website?: string;
  contactEmail?: string;
  reviewReason?: string;
  reviewedAtIso?: string;
  ownerUid: string;
  createdAtIso: string;
}

export interface AuthoritativeRecordDoc {
  id: string;
  orgId: string;
  referenceNumber: string;
  sha256Hash: string;
  documentCategory: string;
  recipientName: string;
  issuedDate: string;
  status: 'active' | 'revoked';
  createdByUid: string;
  createdAtIso: string;
}

export interface ApiKeyDoc {
  id: string;
  ownerUid: string;
  orgId?: string;
  name: string;
  keyPrefix: string;
  status: 'active' | 'revoked';
  usageCount: number;
  createdAtIso: string;
  /** Set by the server on each authenticated /api/v1 request; null if never used. */
  lastUsedAtIso: string | null;
}

export interface AuditLogDoc {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAtIso: string;
}

export function loadGuestVerifications(): UnifiedVerificationRecord[] {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UnifiedVerificationRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveGuestVerification(record: UnifiedVerificationRecord): UnifiedVerificationRecord[] {
  const existing = loadGuestVerifications();
  const updated = [record, ...existing].slice(0, 30);
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota errors
  }
  return updated;
}

export function deleteGuestVerification(id: string): UnifiedVerificationRecord[] {
  const updated = loadGuestVerifications().filter((r) => r.id !== id);
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

/**
 * All persistent data goes through the Worker (/api/data/*), which verifies the
 * Neon Auth token and enforces ownership server-side. The browser never talks
 * to the database directly.
 */
async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; auth?: 'required' | 'optional' } = {}
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = await getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  else if (init.auth !== 'optional') throw new Error('Your session has expired. Please sign in again.');
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/data${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string; field?: string };
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (HTTP ${res.status}).`) as Error & { code?: string; field?: string };
    err.code = data.code;
    err.field = data.field;
    throw err;
  }
  return data;
}

export async function syncUserProfile(_user: AppUser): Promise<UserProfileDoc> {
  const { profile } = await api<{ profile: UserProfileDoc }>('/me/sync', { method: 'POST' });
  if (!profile.onboarding?.phoneFromGoogle) return profile;
  try {
    const accessToken = await getGoogleAccessToken();
    if (!accessToken) return profile;
    return (await api<{ profile: UserProfileDoc }>('/me/phone/google', { method: 'POST', body: { accessToken } })).profile;
  } catch {
    // Google didn't answer: the person types the number instead.
    return profile;
  }
}

/** One entry in the bell (src/server/notifications.ts). */
export interface AppNotification {
  id: string;
  kind: 'scam_report' | 'announcement' | 'report_update' | 'organization' | 'billing' | 'usage';
  title: string;
  body: string | null;
  /** Scam alerts: the confirmed link, number or account. */
  subject: { label: string; value: string } | null;
  /** App page to open, or null. */
  page: string | null;
  unread: boolean;
  createdAtIso: string;
}

export async function fetchNotifications(): Promise<AppNotification[]> {
  return (await api<{ items: AppNotification[] }>('/notifications')).items;
}

/** Marks this alert and everything older as read. */
export async function markNotificationsSeen(id: string): Promise<void> {
  await api('/notifications/seen', { method: 'POST', body: { id } });
}

/** Save a typed phone number against the signed-in Google account. */
export async function savePhone(phone: string): Promise<UserProfileDoc> {
  const { profile } = await api<{ profile: UserProfileDoc }>('/me/phone', { method: 'POST', body: { phone } });
  return profile;
}

/** Re-read the signed-in profile (features change with account type and developer tools). */
export async function refreshProfile(): Promise<UserProfileDoc> {
  const { profile } = await api<{ profile: UserProfileDoc }>('/me/sync', { method: 'POST' });
  return profile;
}

/** Save account onboarding (or a later account-type change). The server validates everything. */
export async function submitOnboarding(body: OnboardingSubmission): Promise<UserProfileDoc> {
  const { profile } = await api<{ profile: UserProfileDoc }>('/me/onboarding', { method: 'POST', body });
  return profile;
}

/** Turn developer tools on or off. Returns the refreshed profile. */
export async function setDeveloperTools(enabled: boolean): Promise<UserProfileDoc> {
  const { profile } = await api<{ profile: UserProfileDoc }>('/me/developer', { method: 'POST', body: { enabled } });
  return profile;
}

export async function updateUserProfileSettings(
  _uid: string,
  updates: { displayName?: string; role?: 'user' | 'business'; retentionDays?: number; orgId?: string },
  actorEmail?: string
): Promise<void> {
  await api('/me', { method: 'PATCH', body: { ...updates, audit: Boolean(actorEmail) } });
}

export async function writeAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
}): Promise<void> {
  // The actor is taken from the verified token on the server, never from the client.
  await api('/audit-logs', {
    method: 'POST',
    body: { action: params.action, targetType: params.targetType, targetId: params.targetId, details: params.details },
  });
}

export async function saveVerificationToFirestore(params: {
  ownerUid: string;
  ownerEmail: string;
  orgId?: string;
  type: VerificationType;
  subjectTitle: string;
  report: UrlAnalysisReport | DocumentAnalysisReport;
}): Promise<UnifiedVerificationRecord> {
  const { verification } = await api<{ verification: UnifiedVerificationRecord }>('/verifications', {
    method: 'POST',
    body: { type: params.type, subjectTitle: params.subjectTitle, orgId: params.orgId, report: params.report },
  });
  return verification;
}

export async function fetchVerificationsFromFirestore(_uid: string, _role: UserRole): Promise<UnifiedVerificationRecord[]> {
  const { verifications } = await api<{ verifications: UnifiedVerificationRecord[] }>('/verifications');
  return verifications;
}

export async function deleteVerificationFromFirestore(id: string): Promise<void> {
  await api(`/verifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createOrganization(params: {
  ownerUid: string;
  ownerEmail: string;
  name: string;
  officialDomain: string;
  sector: string;
  orgType?: string;
  website?: string;
  contactEmail?: string;
}): Promise<OrganizationDoc> {
  const { organization } = await api<{ organization: OrganizationDoc }>('/organizations', {
    method: 'POST',
    body: {
      name: params.name,
      officialDomain: params.officialDomain,
      sector: params.sector,
      orgType: params.orgType,
      website: params.website || undefined,
      contactEmail: params.contactEmail || undefined,
    },
  });
  return organization;
}

export async function fetchUserOrganizations(_uid: string, _role: UserRole): Promise<OrganizationDoc[]> {
  const { organizations } = await api<{ organizations: OrganizationDoc[] }>('/organizations');
  return organizations;
}

export async function createAuthoritativeRecord(params: {
  orgId: string;
  createdByUid: string;
  actorEmail: string;
  referenceNumber: string;
  sha256Hash: string;
  documentCategory: string;
  recipientName: string;
  issuedDate: string;
}): Promise<AuthoritativeRecordDoc> {
  const { record } = await api<{ record: AuthoritativeRecordDoc }>(
    `/organizations/${encodeURIComponent(params.orgId)}/records`,
    {
      method: 'POST',
      body: {
        referenceNumber: params.referenceNumber,
        sha256Hash: params.sha256Hash,
        documentCategory: params.documentCategory,
        recipientName: params.recipientName,
        issuedDate: params.issuedDate,
      },
    }
  );
  return record;
}

export async function fetchAuthoritativeRecords(
  orgId: string,
  _uid: string,
  _role: UserRole
): Promise<AuthoritativeRecordDoc[]> {
  const { records } = await api<{ records: AuthoritativeRecordDoc[] }>(
    `/organizations/${encodeURIComponent(orgId)}/records`
  );
  return records;
}

export async function toggleAuthoritativeRecordStatus(
  orgId: string,
  recordId: string,
  nextStatus: 'active' | 'revoked',
  _actor?: { uid: string; email: string; referenceNumber?: string }
): Promise<void> {
  await api(`/organizations/${encodeURIComponent(orgId)}/records/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    body: { status: nextStatus },
  });
}

export async function createDeveloperApiKey(params: {
  ownerUid: string;
  ownerEmail: string;
  orgId?: string;
  name: string;
}): Promise<{ record: ApiKeyDoc; rawSecret: string }> {
  // The secret is generated server-side and returned once; only its hash is stored.
  return api<{ record: ApiKeyDoc; rawSecret: string }>('/api-keys', {
    method: 'POST',
    body: { name: params.name, orgId: params.orgId },
  });
}

export async function fetchDeveloperApiKeys(_uid: string, _role: UserRole): Promise<ApiKeyDoc[]> {
  const { keys } = await api<{ keys: ApiKeyDoc[] }>('/api-keys');
  return keys;
}

export async function revokeDeveloperApiKey(
  keyId: string,
  _actor?: { uid: string; email: string; keyName?: string }
): Promise<void> {
  await api(`/api-keys/${encodeURIComponent(keyId)}/revoke`, { method: 'POST' });
}

/**
 * The caller's own activity. `platform: true` asks for every user's events and
 * is honoured only for admins (the workspace Audit log page); everywhere else,
 * admins included, sees just their own.
 */
export async function fetchAuditLogs(
  _uid: string,
  _role: UserRole,
  limitCount?: number,
  opts: { platform?: boolean } = {}
): Promise<AuditLogDoc[]> {
  const q = new URLSearchParams();
  if (limitCount) q.set('limit', String(limitCount));
  if (opts.platform) q.set('scope', 'platform');
  const qs = q.toString();
  const { logs } = await api<{ logs: AuditLogDoc[] }>(`/audit-logs${qs ? `?${qs}` : ''}`);
  return logs;
}

const sharedReportIdCache = new Map<string, string>();
const SHARE_ID_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;

export async function publishSharedReport(
  record: UnifiedVerificationRecord,
  _authToken?: string | null
): Promise<string> {
  if (record.ownerUid === 'shared' && SHARE_ID_PATTERN.test(record.id)) {
    return record.id;
  }

  const cacheKey = `${record.id}:${record.referenceId}`;
  const cached = sharedReportIdCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  // Share links are minted server-side: the server verifies the report's
  // integrity signature and derives every displayed field from the payload.
  const res = await fetch('/api/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: record.type,
      subjectTitle: record.subjectTitle,
      report: record.reportPayload,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { shareId?: string; error?: string };
  if (!res.ok || !data.shareId || !SHARE_ID_PATTERN.test(data.shareId)) {
    throw new Error(data.error || 'Unable to create permanent share link.');
  }

  sharedReportIdCache.set(cacheKey, data.shareId);
  return data.shareId;
}

export async function fetchSharedReport(shareId: string): Promise<UnifiedVerificationRecord | null> {
  const cleanId = shareId.trim();
  if (!SHARE_ID_PATTERN.test(cleanId)) {
    return null;
  }
  const { report } = await api<{ report: UnifiedVerificationRecord | null }>(
    `/shared/${encodeURIComponent(cleanId)}`,
    { auth: 'optional' }
  );
  return report;
}

export type FeedbackCategory = 'feature_request' | 'bug_report';
export type FeedbackPriority = 'low' | 'medium' | 'high';

export async function submitQuickFeedback(params: {
  uid: string | null;
  contactEmail?: string;
  category: FeedbackCategory;
  severityOrPriority: FeedbackPriority;
  subject: string;
  message: string;
  pageContext: string;
}): Promise<{ id: string }> {
  return api<{ id: string }>('/feedback', {
    method: 'POST',
    auth: 'optional',
    body: {
      contactEmail: params.contactEmail,
      category: params.category,
      severityOrPriority: params.severityOrPriority,
      subject: params.subject,
      message: params.message,
      pageContext: params.pageContext,
    },
  });
}
