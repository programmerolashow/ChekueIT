import { getAuthToken } from './auth';

const SESSION_KEY = 'chekueit_admin_session';

/** Admin unlock token: kept for this tab only and never in localStorage. */
export const adminSession = {
  get: (): string | null => sessionStorage.getItem(SESSION_KEY),
  set: (token: string) => sessionStorage.setItem(SESSION_KEY, token),
  clear: () => sessionStorage.removeItem(SESSION_KEY),
};

export class AdminApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly field?: string) {
    super(message);
  }
}

/** Fired when the server says the panel is locked, so the UI can ask again. */
export const ADMIN_LOCKED_EVENT = 'chekueit:admin-locked';

/** Thin client for /api/admin. The server enforces every permission. */
export async function adminApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getAuthToken();
  if (!token) throw new AdminApiError('Your session has expired. Please sign in again.', 401);
  const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  const unlock = adminSession.get();
  if (unlock) headers['X-Admin-Session'] = unlock;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/admin${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string; field?: string };
  if (!res.ok) {
    if (data.code === 'admin_session_required') {
      adminSession.clear();
      window.dispatchEvent(new Event(ADMIN_LOCKED_EVENT));
    }
    throw new AdminApiError(data.error || `Request failed (HTTP ${res.status}).`, res.status, data.code, data.field);
  }
  return data;
}

export type AdminRole = 'SUPER_ADMIN' | 'ADMIN' | 'SECURITY_ADMIN' | 'SUPPORT_ADMIN' | 'BILLING_ADMIN';

export interface AdminOverview {
  users: { total: number; suspended: number; new_7d: number; active_30d: number };
  organisations: { byStatus: Record<string, number>; byType: Record<string, number>; awaitingReview: number };
  verifications: { byType: Record<string, number>; byStatus: Record<string, number>; highRisk: number };
  trend: Array<{ day: string; verifications: number; signups: number }>;
  apiKeys: { active: number; usage: number };
  growth: { active_orgs_30d: number; new_orgs_30d: number; developers: number; new_developers_30d: number; accounts_with_key: number; accounts_calling_30d: number };
  feedback: { new: number; total: number };
  admins: Record<string, number>;
  providers: Array<{ id: string; name: string; configured: boolean }>;
  generatedAt: string;
}

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  accountType: 'personal' | 'developer' | 'business' | 'institution' | null;
  developerEnabled: boolean;
  onboardingCompletedAtIso: string | null;
  firstName: string | null;
  lastName: string | null;
  country: string | null;
  region: string | null;
  phone: string | null;
  /** 'google' = read from their Google account, 'user' = typed in. */
  phoneSource: 'google' | 'user' | null;
  status: 'active' | 'suspended';
  suspendedReason: string | null;
  adminRole: AdminRole | null;
  orgId: string | null;
  createdAtIso: string | null;
  lastSeenAtIso: string | null;
  verificationCount?: number;
}

export interface AdminOrg {
  id: string;
  name: string;
  officialDomain: string;
  sector: string;
  orgType: string;
  verificationStatus: 'pending' | 'under_review' | 'info_requested' | 'verified' | 'rejected' | 'suspended' | 'revoked';
  accountCategory: 'business' | 'institution';
  displayName?: string;
  legalForm?: string;
  country?: string;
  region?: string;
  address?: string;
  registrationScheme?: string;
  registrationNumber?: string;
  taxId?: string;
  intendedUses: string[];
  website: string | null;
  contactEmail: string | null;
  reviewReason: string | null;
  reviewedAtIso: string | null;
  ownerEmail: string | null;
  memberCount: number;
  recordCount: number;
  createdAtIso: string;
  updatedAtIso?: string;
  reinstatementRequestedAtIso?: string;
  description?: string;
  websiteProvedAtIso?: string;
  /** The logo the public sees, and one that waits for ChekueIT. */
  logoId?: string;
  logoWaitingId?: string;
  logoWaitingSinceIso?: string;
  logoRefusedReason?: string;
}

export interface AdminVerification {
  id: string;
  referenceId: string;
  type: 'document' | 'qr' | 'url';
  verificationStatus: string;
  riskScore: number;
  riskClassification: string;
  ownerEmail: string | null;
  createdAtIso: string | null;
}

export interface AdminAuditLog {
  id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  result: 'success' | 'denied' | 'failed';
  createdAtIso: string | null;
}

export interface AdminSetting {
  key: string;
  value: unknown;
  default: unknown;
  label: string;
  description: string;
  sensitive: boolean;
  updatedAtIso: string | null;
  updatedBy: string | null;
}

export interface AdminEntry {
  userId: string;
  role: AdminRole;
  email: string;
  displayName: string;
  status: string;
  grantedBy: string | null;
  grantedAtIso: string | null;
  hasCredentials: boolean;
  permissions: string[];
}

export interface AdminFeedback {
  id: string;
  category: 'feature_request' | 'bug_report' | 'support_request';
  priority: 'low' | 'medium' | 'high';
  subject: string;
  message: string;
  pageContext: string;
  status: 'new' | 'reviewed' | 'resolved';
  contactEmail: string | null;
  createdAtIso: string | null;
}

/** A notification an administrator sent to every account. */
export interface AdminAnnouncement {
  id: string;
  title: string;
  body: string;
  sentBy: string | null;
  createdAtIso: string;
}

export interface AdminNotification {
  id: string;
  tone: 'info' | 'warning' | 'danger';
  title: string;
  detail: string;
  tab: string;
}

export interface AdminSessionStatus {
  unlocked: boolean;
  expiresAtIso: string | null;
  credentialsConfigured: boolean;
  /** A new admin (never a Super admin) who has yet to choose their sign-in. */
  canCreateCredentials: boolean;
  lockedUntilIso: string | null;
}

export interface AdminSecurity {
  loginEmail: string | null;
  passwordUpdatedAtIso: string | null;
  activeSessions: number;
}

export interface AdminPlan {
  id: string;
  name: string;
  description: string | null;
  /** In-app checks per month; null = unlimited. */
  appMonthlyChecks: number | null;
  /** Rolling limits on in-app checks; null = no limit. */
  checksPerMinute: number | null;
  checksPerHour: number | null;
  liveMonthlyQuota: number;
  testMonthlyQuota: number;
  ratePerMinute: number;
  maxUploadMb: number;
  maxKeys: number;
  maxWebhooks: number;
  sentryMonthlyMessages: number | null;
  historyDays: number | null;
  browserGuard: boolean;
  maxMembers: number | null;
  activityDays: number | null;
  active: boolean;
  isDefault: boolean;
  audience: 'personal' | 'organization' | 'developer';
  /** Prices in kobo, VAT-exclusive. */
  priceMonthlyKobo: number;
  priceYearlyKobo: number;
  sortOrder: number;
  /** Accounts on this plan (the default plan includes everyone without one). */
  accounts?: number;
  updatedAtIso: string | null;
}

export interface AdminUsage {
  planId: string;
  planName: string;
  limit: number | null;
  used: number;
  periodStartIso: string;
  resetsAtIso: string;
}
