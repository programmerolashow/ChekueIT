/**
 * Customer-facing capabilities ("features"). One function decides what an
 * account may use; the Worker enforces it on every route and the profile
 * response hands the same list to the UI, which only shapes navigation.
 *
 * Admin permissions (rbac.ts) are a separate layer for /api/admin.
 */
import { hasGlobalDataAccess, type AdminRole } from './rbac.ts';

export const FEATURES = ['verify', 'history', 'developer', 'organization', 'admin'] as const;
export type Feature = (typeof FEATURES)[number];

export interface AccountFacts {
  accountType: 'user' | 'business';
  developerEnabled: boolean;
  apiAccessSuspended: boolean;
  orgMember: boolean;
  adminRole: AdminRole | null;
}

export function featuresFor(f: AccountFacts): Feature[] {
  const out: Feature[] = ['verify', 'history'];
  const platformAdmin = hasGlobalDataAccess(f.adminRole);
  if ((f.developerEnabled && !f.apiAccessSuspended) || platformAdmin) out.push('developer');
  if (f.accountType === 'business' || f.orgMember || platformAdmin) out.push('organization');
  if (f.adminRole) out.push('admin');
  return out;
}
