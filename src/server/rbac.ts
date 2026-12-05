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
  ],
  SUPPORT_ADMIN: ['users.read', 'organisations.read', 'verifications.read', 'support.read', 'support.update'],
  BILLING_ADMIN: ['analytics.read', 'users.read', 'organisations.read', 'billing.read', 'billing.manage'],
};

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
