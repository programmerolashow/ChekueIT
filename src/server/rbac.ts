/**
 * Administrative RBAC. Roles live in `admin_roles` (bound to the immutable
 * user id); permissions are derived here so they are versioned with the code
 * that enforces them. Every /api/admin route checks a permission server-side.
 */

export const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN', 'SECURITY_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const PERMISSIONS = [
  'analytics.read',
  'users.read',
  'users.update',
  'users.suspend',
  // Keep somebody's API request log for a legal matter. Only the Super admin.
  'users.hold',
  'organisations.read',
  'organisations.review',
  'organisations.approve',
  'institutions.manage',
  'verifications.read',
  'verifications.read_content',
  'threats.manage',
  'integrations.read',
  'integrations.manage',
  'billing.read',
  'billing.manage',
  'settings.manage',
  'admins.manage',
  'audit_logs.read',
  'support.read',
  'support.update',
  // Reading and acting are separate, so a role can follow the work without deciding it.
  'org_requests.read',
  'community.read',
  'user_feedback.read',
  'user_feedback.manage',
  'announcements.read',
  'announcements.manage',
  // Outages and planned work on the public status page.
  'status.manage',
  'settings.read',
  // Complaints: read and note within complaintScope, manage = talk to the customer and decide,
  // develop = the technical work on escalated ones, which only the Super admin does.
  'complaints.read',
  'complaints.note',
  'complaints.manage',
  'complaints.develop',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  SUPER_ADMIN: PERMISSIONS,
  ADMIN: [
    'analytics.read',
    'users.read',
    'users.update',
    'users.suspend',
    'organisations.read',
    'organisations.review',
    'organisations.approve',
    'institutions.manage',
    'verifications.read',
    'integrations.read',
    'billing.read',
    'audit_logs.read',
    'support.read',
    'support.update',
    'org_requests.read',
    'community.read',
    'user_feedback.read',
    'announcements.read',
    'status.manage',
    'settings.read',
    'complaints.read',
    'complaints.note',
    'complaints.manage',
  ],
  SECURITY_ADMIN: [
    'analytics.read',
    'users.read',
    'users.suspend',
    'organisations.read',
    'verifications.read',
    'verifications.read_content',
    'threats.manage',
    'integrations.read',
    'integrations.manage',
    'audit_logs.read',
    'community.read',
    'announcements.read',
    'status.manage', // told about outages too (opsAlerts.ts)
    'settings.read',
    'complaints.read',
    'complaints.note',
  ],
  SUPPORT_ADMIN: [
    'analytics.read',
    'users.read',
    'organisations.read',
    'verifications.read',
    'support.read',
    'support.update',
    'org_requests.read',
    'community.read',
    'user_feedback.read',
    'announcements.read',
    'complaints.read',
    'complaints.note',
    'complaints.manage',
  ],
  BILLING_ADMIN: ['analytics.read', 'users.read', 'organisations.read', 'billing.read', 'billing.manage', 'announcements.read', 'settings.read', 'complaints.read', 'complaints.note'],
};

/** Complaint categories a role may open; null = all of them. */
export function complaintScope(role: AdminRole | null | undefined): readonly string[] | null {
  if (role === 'BILLING_ADMIN') return ['payment'];
  if (role === 'SECURITY_ADMIN') return ['security_privacy'];
  return role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'SUPPORT_ADMIN' ? null : [];
}

export function isAdminRole(v: unknown): v is AdminRole {
  return typeof v === 'string' && (ADMIN_ROLES as readonly string[]).includes(v);
}

export function permissionsFor(role: AdminRole | null | undefined): Permission[] {
  return role ? [...ROLE_PERMISSIONS[role]] : [];
}

export function hasPermission(role: AdminRole | null | undefined, permission: Permission): boolean {
  return !!role && ROLE_PERMISSIONS[role].includes(permission);
}

/** Roles that see platform-wide data in the ordinary (non-admin) data routes. */
export function hasGlobalDataAccess(role: AdminRole | null | undefined): boolean {
  return role === 'SUPER_ADMIN' || role === 'ADMIN';
}
