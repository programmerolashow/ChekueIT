import type { OnboardingSubmission } from '../shared/onboarding';
import type {
  DocumentAnalysisReport,
  UnifiedVerificationRecord,
  UrlAnalysisReport,
  UserRole,
  VerificationType,
} from '../types/security';
import { downloadBlob } from './orgApi';
import { getAuthToken, getGoogleAccessToken, type AppUser } from './auth';
import type { AdminRole } from './adminApi';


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
    /** Organisation types this account was already given; any other needs an approved application. */
    heldOrgTypes?: Array<'business' | 'institution'>;
  };
  orgId?: string;
  /** null = as long as the plan. */
  retentionDays: number | null;
  preferredLanguage?: string;
  /** False until the person has picked a language once. */
  languageChosen?: boolean;
  /** False until the person has given their country and time zone once. */
  regionConfirmed?: boolean;
  /** ISO country code of the account. Not a location. */
  country?: string | null;
  /** null = the device's own time zone. */
  timezone?: string | null;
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

/**
 * All persistent data goes through the Worker (/api/data/*), which verifies the
 * Neon Auth token and enforces ownership server-side. The browser never talks
 * to the database directly.
 */
export async function api<T>(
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
  kind: 'scam_report' | 'announcement' | 'report_update' | 'organization' | 'billing' | 'usage' | 'support';
  title: string;
  body: string | null;
  /** Scam alerts: the confirmed link, number or account. */
  subject: { label: string; value: string } | null;
  /** App page to open, with an optional section ('support/cmp_…'), or null. */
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
  updates: { displayName?: string; role?: 'user' | 'business'; retentionDays?: number | null; orgId?: string },
  actorEmail?: string
): Promise<void> {
  await api('/me', { method: 'PATCH', body: { ...updates, audit: Boolean(actorEmail) } });
}

/** Saves the language on the account, so it follows the person to every device. */
export async function saveLanguage(preferredLanguage: string): Promise<void> {
  await api('/me/preferences', { method: 'PATCH', body: { preferredLanguage } });
}

/** Saves the country or time zone. null = follow the device's zone. */
export async function saveRegion(change: { country?: string; timezone?: string | null }): Promise<{ country: string | null; timezone: string | null }> {
  const saved = await api<{ country: string | null; timezone: string | null }>('/me/preferences', { method: 'PATCH', body: change });
  return { country: saved.country, timezone: saved.timezone };
}

/** Saves the person's data as one JSON file. A download cut short is refused, never saved as if complete. */
export async function downloadMyData(): Promise<void> {
  const token = await getAuthToken();
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  const res = await fetch('/api/data/me/export', { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || 'The download could not be prepared. Please try again.');
  const text = await res.text();
  try {
    JSON.parse(text);
  } catch {
    throw new Error('The download was cut short. Please try again.');
  }
  downloadBlob(new Blob([text], { type: 'application/json' }), `chekueit-data-${new Date().toISOString().slice(0, 10)}.json`);
}

/** Deletes the account for good. `email` is what the person typed to confirm. */
export async function deleteMyAccount(email: string): Promise<void> {
  await api('/me/delete', { method: 'POST', body: { email } });
}

export async function countReportsOlderThan(days: number): Promise<number> {
  return (await api<{ count: number }>(`/me/reports-older-than?days=${days}`)).count;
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

/** One page of the history, newest first. `next` opens the following page; null on the last one. */
export async function fetchVerificationsFromFirestore(before?: string): Promise<{ records: UnifiedVerificationRecord[]; next: string | null }> {
  const { verifications, next } = await api<{ verifications: UnifiedVerificationRecord[]; next: string | null }>(`/verifications${before ? `?${new URLSearchParams({ before })}` : ''}`);
  return { records: verifications, next };
}

/** Saved reports the current plan does not show. They are kept. */
export async function hiddenReports(): Promise<{ count: number; days: number | null }> {
  const r = await api<{ hiddenReports: number; historyDays: number | null }>('/me/usage');
  return { count: r.hiddenReports, days: r.historyDays };
}

export async function deleteVerificationFromFirestore(id: string): Promise<void> {
  await api(`/verifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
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
  if (opts.platform) {
    // Everyone's events are only for an unlocked admin session.
    const { adminApi } = await import('./adminApi');
    return (await adminApi<{ logs: AuditLogDoc[] }>(`/activity?${q}`)).logs;
  }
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
