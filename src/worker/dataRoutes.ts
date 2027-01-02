/**
 * App data API (replaces direct browser access to Firestore). Every route
 * authenticates the Neon Auth JWT and enforces, server-side, the ownership
 * rules firestore.rules used to enforce. The browser never talks to Postgres.
 */
import { API_TERMS_VERSION } from '../shared/apiTerms.ts';
import crypto from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { db } from '../server/db.ts';
import { verifyNeonAuthToken, type AuthUser } from '../server/neonAuth.ts';
import { verifyReportSignature } from '../server/reportIntegrity.ts';
import { getSettings } from '../server/settings.ts';
import {
  API_SCOPES,
  SCOPE_DESCRIPTIONS,
  generateApiKey,
  isApiScope,
  planFor,
  type ApiEnvironment,
} from '../server/apiPlatform.ts';
import { EVENT_DESCRIPTIONS, WEBHOOK_EVENTS, addWebhook, deliver, encryptSecret, enqueueEvent, newWebhookSecret, validateWebhookUrl } from '../server/webhooks.ts';
import { hasGlobalDataAccess, isAdminRole, permissionsFor, type AdminRole } from '../server/rbac.ts';
import { featuresFor, type Feature } from '../server/entitlements.ts';
import { ORG_TYPE_FOR_INSTITUTION, validateOnboarding } from '../server/onboarding.ts';
import { sendEmail } from '../server/email.ts';
import { redactForSharing, redactText } from '../shared/destination.ts';
import { communityIntel } from '../server/community/intel.ts';
import { lookupAuthoritativeHash } from '../server/documentPipeline.ts';
import { extractRegistrableDomain } from '../server/threatIntel.ts';
import type { DocumentAnalysisReport, UrlAnalysisReport } from '../types/security.ts';
import { welcomeEmail } from '../server/emailTemplates.ts';
import { linkOrigin } from '../shared/site.ts';
import { isCountry, isCurrency, isTimeZone } from '../shared/regions.ts';
import { parsePhone, savePhoneFromGoogle, saveTypedPhone, syncPhone } from '../server/phone.ts';
import { listNotifications, markSeen } from '../server/notifications.ts';
import { isLanguage, LANGUAGES, languageOf } from '../shared/languages.ts';
import { PAGE, readCursor, splitPage } from './paging.ts';
import { appUsageFor, historyDaysFor, sentryUsageFor, teamUsageFor, usageWindow } from '../server/usage.ts';
import { isDeletedEmail } from '../server/accountData.ts';
import { reportsOlderThan } from '../server/retention.ts';
import { CLOSED_STATUSES, KEY_ROLES, LOCKED_STATUSES } from '../server/org.ts';
import { heldOrgTypes } from '../server/orgApplications.ts';

type Role = 'user' | 'business' | 'admin';
/** isAdmin = platform-wide data access (SUPER_ADMIN / ADMIN). adminRole drives /api/admin permissions. */
export type Caller = {
  uid: string;
  email: string;
  name: string;
  isAdmin: boolean;
  adminRole: AdminRole | null;
  /** Customer capabilities (entitlements.ts); enforced by requireFeature. */
  features: Feature[];
  /** May use the developer tools: a GitHub or GitLab identity, or an account type that does not need one (developer_identity_ok). */
  developerVerified: boolean;
  /** What is really connected. */
  identity: { verified: boolean; providers: string[] };
};
export type DataEnv = { Variables: { authUser?: AuthUser; caller?: Caller; /** What staff wrote for each other with a decision. */ staffNote?: string } };

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const SHARE_ID = /^[a-zA-Z0-9_-]{16,128}$/;
const HASH = /^[0-9a-f]{64}$/;
const TYPES = ['document', 'qr', 'url'];
const CLASSIFICATIONS = ['Low Risk', 'Moderate Risk', 'Elevated Risk', 'High Risk', 'Critical Risk'];
const STATUSES = ['VERIFIED', 'SAFE INDICATORS', 'SUSPICIOUS', 'HIGH RISK', 'UNVERIFIED', 'ANALYSIS FAILED'];

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}
function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function iso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') return new Date(v).toISOString();
  return new Date().toISOString();
}
function len(s: string, min: number, max: number): boolean {
  return s.length >= min && s.length <= max;
}

/**
 * Admin role for a user id (never an email: emails can change hands).
 * Also returns account status so suspended users are refused everywhere.
 */
export async function loadAccess(uid: string): Promise<{
  adminRole: AdminRole | null;
  suspended: boolean;
  /** The owner deleted this account; its last sign-in token may still be valid for a few minutes. */
  deleted: boolean;
  suspendedReason: string | null;
  features: Feature[];
  developerVerified: boolean;
  identity: Caller['identity'];
  /** True for a non-exempt account that hasn't finished onboarding (ADMIN / SUPER_ADMIN are exempt). */
  onboardingRequired: boolean;
  /** True when they signed in with Google after phone_required_since and have no number on file. */
  phoneRequired: boolean;
}> {
  const sql = db();
  const phoneSince = (await getSettings()).phone_required_since || null;
  const [r] = await sql`
    SELECT (SELECT role FROM admin_roles WHERE user_id = ${uid}) AS admin_role,
           u.email, u.status, u.suspended_reason, u.role AS account_type, u.developer_enabled, u.onboarding_completed_at,
           CASE WHEN ${phoneSince}::timestamptz IS NULL OR u.phone IS NOT NULL THEN false ELSE
             EXISTS (SELECT 1 FROM neon_auth.account a WHERE a."userId"::text = ${uid} AND a."providerId" = 'google')
             AND EXISTS (SELECT 1 FROM neon_auth.session s WHERE s."userId"::text = ${uid} AND s."createdAt" >= ${phoneSince}::timestamptz)
           END AS phone_required,
           developer_identity_ok(${uid}) AS developer_verified,
           EXISTS (SELECT 1 FROM developer_verifications WHERE user_id = ${uid} AND status = 'verified') AS identity_verified,
           ARRAY(SELECT provider FROM developer_identities WHERE user_id = ${uid} ORDER BY created_at) AS identity_providers,
           (SELECT access FROM api_accounts WHERE user_id = ${uid}) AS api_access,
           EXISTS (SELECT 1 FROM organization_members WHERE user_id = ${uid}) AS org_member
    FROM (SELECT 1) one LEFT JOIN app_users u ON u.id = ${uid}`;
  const adminRole = isAdminRole(r?.admin_role) ? r.admin_role : null;
  return {
    adminRole,
    suspended: r?.status === 'suspended',
    deleted: isDeletedEmail(r?.email),
    suspendedReason: (r?.suspended_reason as string | null) ?? null,
    features: featuresFor({
      accountType: r?.account_type === 'business' ? 'business' : 'user',
      developerEnabled: r?.developer_enabled === true,
      apiAccessSuspended: r?.api_access === 'suspended',
      orgMember: r?.org_member === true,
      adminRole,
    }),
    developerVerified: r?.developer_verified === true,
    identity: { verified: r?.identity_verified === true, providers: (r?.identity_providers as string[] | undefined) ?? [] },
    onboardingRequired: !hasGlobalDataAccess(adminRole) && !r?.onboarding_completed_at,
    phoneRequired: r?.phone_required === true,
  };
}

/**
 * Data routes a signed-in user may call before finishing onboarding: loading
 * the profile, submitting onboarding, connecting GitHub or GitLab (a step of a
 * developer's onboarding), recording the sign-in event. Everything
 * else under /api/data answers 403 onboarding_required until it is done. The
 * same routes stay open while a phone number is still needed (phone_required).
 */
const ONBOARDING_OPEN = new Set(['/me/sync', '/me/onboarding', '/me/phone', '/me/phone/google', '/me/preferences', '/audit-logs', '/developer/identity', '/developer/identity/connect', '/developer/identity/disconnect']);

/** True when the uid holds an admin role (used by non-data routes, e.g. provider probes). */
export async function isAdminUser(uid: string): Promise<boolean> {
  return (await loadAccess(uid)).adminRole !== null;
}

/** Returns orgId when the caller belongs to it in one of these roles and it is not suspended, else null. Admins get no exception. */
async function permittedOrgId(caller: Caller, raw: unknown, roles = ['owner', 'analyst', 'viewer']): Promise<string | null> {
  const orgId = str(raw, 128);
  if (!orgId || !ID.test(orgId)) return null;
  const sql = db();
  const rows = await sql`SELECT 1 FROM organization_members m JOIN organizations o ON o.id = m.org_id
    WHERE m.org_id = ${orgId} AND m.user_id = ${caller.uid} AND m.suspended_at IS NULL AND m.member_role = ANY(${roles}) AND NOT o.verification_status = ANY(${CLOSED_STATUSES})`;
  return rows.length ? orgId : null;
}

export async function audit(caller: Caller, action: string, targetType: string, targetId: string, details: string, orgId: string | null = null) {
  const sql = db();
  await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details, org_id)
    VALUES (${makeId('log')}, ${caller.uid}, ${caller.email.slice(0, 254)}, ${action.slice(0, 100)},
            ${targetType.slice(0, 60)}, ${targetId.slice(0, 128)}, ${details.slice(0, 600) || '-'}, ${orgId})`;
}

/** Sets authUser when a valid Neon Auth bearer token is present (guests allowed). */
export const optionalAuth: MiddlewareHandler<DataEnv> = async (c, next) => {
  const h = c.req.header('authorization');
  if (h?.startsWith('Bearer ') && !/^Bearer chkx?_/.test(h)) {
    const token = h.slice(7).trim();
    if (token) {
      try {
        c.set('authUser', await verifyNeonAuthToken(token));
      } catch {
        // invalid/expired token: treated as guest
      }
    }
  }
  await next();
};

/** Requires a signed-in user with a verified email (same bar as firestore.rules isVerifiedUser). */
export const requireUser: MiddlewareHandler<DataEnv> = async (c, next) => {
  const u = c.get('authUser');
  if (!u) return c.json({ error: 'Sign in required.' }, 401);
  if (u.emailVerified !== true || !u.email) {
    return c.json({ error: 'Your email address must be verified to use this feature.' }, 403);
  }
  const email = u.email.toLowerCase();
  const access = await loadAccess(u.uid);
  if (access.deleted) return c.json({ error: 'This account was deleted.', code: 'account_deleted' }, 403);
  if (access.suspended) {
    return c.json(
      {
        error: `This account is suspended${access.suspendedReason ? `: ${access.suspendedReason}` : '.'} Contact support if you believe this is a mistake.`,
        code: 'account_suspended',
      },
      403
    );
  }
  const dataPath = c.req.path.startsWith('/api/data/') ? c.req.path.slice('/api/data'.length) : null;
  if (access.onboardingRequired && dataPath !== null && !ONBOARDING_OPEN.has(dataPath)) {
    return c.json({ error: 'Finish setting up your account first.', code: 'onboarding_required' }, 403);
  }
  if (access.phoneRequired && dataPath !== null && !ONBOARDING_OPEN.has(dataPath)) {
    return c.json({ error: 'Add your phone number first.', code: 'phone_required' }, 403);
  }
  c.set('caller', {
    uid: u.uid,
    email,
    name: u.name || email,
    isAdmin: hasGlobalDataAccess(access.adminRole),
    adminRole: access.adminRole,
    features: access.features,
    developerVerified: access.developerVerified,
    identity: access.identity,
  });
  await next();
};

const FEATURE_DENIED: Partial<Record<Feature, string>> = {
  developer: 'Developer tools are not turned on for this account. You can turn them on in Settings.',
  organization: 'Organisation tools are for business accounts. You can apply for one in Settings.',
};

/** Use after requireUser: refuses callers whose account lacks the feature. */
export function requireFeature(feature: Feature): MiddlewareHandler<DataEnv> {
  return async (c, next) => {
    const me = c.get('caller');
    if (!me || !me.features.includes(feature)) {
      return c.json({ error: FEATURE_DENIED[feature] ?? 'This feature is not available on your account.', code: 'feature_not_enabled', feature }, 403);
    }
    await next();
  };
}

/**
 * The one guard for everything on the Developers pages, reading included. Use
 * after requireUser, which already refused accounts that did not finish setup.
 * Every answer comes from the database on this request: nothing in the browser
 * or an old sign-in can change it.
 */
export const requireDeveloper: MiddlewareHandler<DataEnv> = async (c, next) => {
  const me = c.get('caller');
  if (!me?.features.includes('developer')) return c.json({ error: FEATURE_DENIED.developer, code: 'feature_not_enabled', feature: 'developer' }, 403);
  if (!me.developerVerified) return c.json({ error: 'Verify your developer identity with GitHub or GitLab first.', code: 'developer_identity_required' }, 403);
  await next();
};

export const data = new Hono<DataEnv>();
data.use('*', optionalAuth);

// ─── Profile ────────────────────────────────────────────────────────────────

type Onboarding = {
  required: boolean;
  completedAtIso: string | null;
  /** Inferred from trusted records (owned organisation, existing API use); never from the email. */
  suggestedType: 'developer' | 'business' | 'institution' | null;
  prefill: { firstName: string; lastName: string; country: string | null; region: string | null; phone: string | null };
  phoneRequired: boolean;
  phoneFromGoogle: boolean;
  /** Organisation types this account was already given. Any other one needs an approved application. */
  heldOrgTypes: Array<'business' | 'institution'>;
};

function profileOut(r: Record<string, unknown>, me: Caller, onboarding?: Onboarding) {
  return {
    uid: r.id,
    email: r.email,
    displayName: r.display_name,
    role: (me.adminRole ? 'admin' : r.role === 'business' ? 'business' : 'user') as Role,
    adminRole: me.adminRole,
    permissions: permissionsFor(me.adminRole),
    features: me.features,
    developerEnabled: r.developer_enabled === true,
    developerVerified: me.developerVerified,
    developerIdentity: me.identity,
    accountType: (r.account_type as string | null) ?? null,
    onboarding,
    orgId: r.org_id || '',
    /** null = as long as the plan. */
    retentionDays: r.retention_days == null ? null : Number(r.retention_days),
    preferredLanguage: languageOf(r.preferred_language).code,
    /** False until the person has picked a language once. */
    languageChosen: r.language_updated_at != null,
    country: (r.country as string | null) ?? null,
    /** null = the device's own time zone. */
    timezone: (r.timezone as string | null) ?? null,
    /** False until the person has given both once; the app then asks. */
    regionConfirmed: r.region_confirmed_at != null,
  };
}

/** Onboarding state for the profile response (sync and onboarding submit). */
async function onboardingFor(r: Record<string, unknown>, uid: string, required: boolean): Promise<Onboarding> {
  const [phone, held] = await Promise.all([syncPhone(uid), heldOrgTypes(uid)]);
  let suggestedType: Onboarding['suggestedType'] = null;
  if (required) {
    const sql = db();
    const [org] = await sql`SELECT account_category FROM organizations WHERE owner_id = ${uid} ORDER BY created_at LIMIT 1`;
    const owned = org ? (org.account_category === 'institution' ? 'institution' : 'business') : null;
    if (owned && held.includes(owned)) suggestedType = owned;
    // Only someone who chose Developer starts connecting GitHub or GitLab during setup.
    else if (r.developer_enabled === true || (await sql`SELECT 1 FROM developer_verifications WHERE user_id = ${uid}`).length) suggestedType = 'developer';
  }
  const name = String(r.display_name ?? '').trim().split(/\s+/);
  return {
    required,
    completedAtIso: r.onboarding_completed_at ? iso(r.onboarding_completed_at) : null,
    suggestedType,
    prefill: {
      firstName: (r.first_name as string | null) ?? (name.length > 1 ? name.slice(0, -1).join(' ') : name[0] ?? ''),
      lastName: (r.last_name as string | null) ?? (name.length > 1 ? name[name.length - 1] : ''),
      country: (r.country as string | null) ?? null,
      region: (r.region as string | null) ?? null,
      phone: (r.phone as string | null) ?? null,
    },
    phoneRequired: phone.required,
    phoneFromGoogle: phone.tryGoogle,
    heldOrgTypes: held,
  };
}

data.post('/me/sync', requireUser, async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  if (!me.adminRole) {
    const settings = await getSettings();
    if (!settings.registrations_open) {
      const existing = await sql`SELECT 1 FROM app_users WHERE id = ${me.uid}`;
      if (!existing.length) {
        return c.json({ error: 'New registrations are currently closed.', code: 'registrations_closed' }, 403);
      }
    }
  }
  const [row] = await sql`
    INSERT INTO app_users (id, email, display_name, role)
    VALUES (${me.uid}, ${me.email}, ${(me.name || 'ChekueIT User').slice(0, 120)}, ${me.adminRole ? 'admin' : 'user'})
    ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, last_seen_at = now()
    RETURNING *`;
  const { features, developerVerified, identity, onboardingRequired } = await loadAccess(me.uid);
  return c.json({ profile: profileOut(row, { ...me, features, developerVerified, identity }, await onboardingFor(row, me.uid, onboardingRequired)) });
});

/** The caller's full profile, re-read after a change. */
async function freshProfile(me: Caller) {
  const [row] = await db()`SELECT * FROM app_users WHERE id = ${me.uid}`;
  const { features, developerVerified, identity, onboardingRequired } = await loadAccess(me.uid);
  return profileOut(row, { ...me, features, developerVerified, identity }, await onboardingFor(row, me.uid, onboardingRequired));
}

// ─── Language, country, time zone, currency ───────────────────────────────────────────────────────────────
// Only ever the caller's own row. Four separate choices: changing one never changes another.
const preferencesOut = (r: Record<string, unknown>) => ({
  preferredLanguage: languageOf(r.preferred_language).code,
  languageUpdatedAtIso: r.language_updated_at ? iso(r.language_updated_at) : null,
  country: (r.country as string | null) ?? null,
  timezone: (r.timezone as string | null) ?? null,
  preferredCurrency: (r.preferred_currency as string | null) ?? null,
});

data.get('/me/preferences', requireUser, async (c) => {
  const [row] = await db()`SELECT preferred_language, language_updated_at, country, timezone, preferred_currency FROM app_users WHERE id = ${c.get('caller')!.uid}`;
  return c.json({ ...preferencesOut(row ?? {}), languages: LANGUAGES.map((l) => ({ code: l.code, name: l.native, dir: l.dir })) });
});

data.patch('/me/preferences', requireUser, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown> | null;
  const b = body ?? {};
  const has = (k: string) => b[k] !== undefined;
  if (!['preferredLanguage', 'country', 'timezone', 'preferredCurrency'].some(has)) return c.json({ error: 'Choose a language from the list.', field: 'preferredLanguage' }, 400);
  if (has('preferredLanguage') && !isLanguage(b.preferredLanguage)) return c.json({ error: 'Choose a language from the list.', field: 'preferredLanguage' }, 400);
  if (has('country') && !isCountry(b.country)) return c.json({ error: 'Choose a country.', field: 'country' }, 400);
  if (has('timezone') && b.timezone !== null && !isTimeZone(b.timezone)) return c.json({ error: 'Choose a time zone from the list.', field: 'timezone' }, 400);
  if (has('preferredCurrency') && b.preferredCurrency !== null && !isCurrency(b.preferredCurrency)) return c.json({ error: 'Choose a currency from the list.', field: 'preferredCurrency' }, 400);
  // A state or region belongs to its country, so it is cleared when the country changes.
  const [row] = await db()`UPDATE app_users SET
      preferred_language = CASE WHEN ${has('preferredLanguage')} THEN ${(b.preferredLanguage as string) ?? null} ELSE preferred_language END,
      language_updated_at = CASE WHEN ${has('preferredLanguage')} THEN now() ELSE language_updated_at END,
      region = CASE WHEN ${has('country')} AND country IS DISTINCT FROM ${(b.country as string) ?? null} THEN NULL ELSE region END,
      country = CASE WHEN ${has('country')} THEN ${(b.country as string) ?? null} ELSE country END,
      timezone = CASE WHEN ${has('timezone')} THEN ${(b.timezone as string | null) ?? null} ELSE timezone END,
      region_confirmed_at = CASE WHEN ${has('country') && has('timezone')} THEN COALESCE(region_confirmed_at, now()) ELSE region_confirmed_at END,
      preferred_currency = CASE WHEN ${has('preferredCurrency')} THEN ${(b.preferredCurrency as string | null) ?? null} ELSE preferred_currency END,
      updated_at = now()
    WHERE id = ${c.get('caller')!.uid} RETURNING preferred_language, language_updated_at, country, timezone, preferred_currency`;
  if (!row) return c.json({ error: 'Finish signing in first.' }, 409);
  return c.json(preferencesOut(row));
});

// ─── Phone number ───────────────────────────────────────────────────────────
// Stored with the id of the Google account the person signed in with.
const PHONE_ERROR = 'Enter a valid phone number, e.g. 0803 000 0000 or +44 20 7946 0000.';
data.post('/me/phone', requireUser, async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown> | null;
  const [who] = await db()`SELECT country FROM app_users WHERE id = ${me.uid}`;
  const phone = parsePhone(body?.phone, who?.country as string | null);
  if (!phone) return c.json({ error: PHONE_ERROR, field: 'phone' }, 400);
  await saveTypedPhone(me.uid, phone);
  await audit(me, 'PHONE_SAVED', 'userProfile', me.uid, 'Phone number entered and linked to the Google account.');
  return c.json({ profile: await freshProfile(me) });
});

data.post('/me/phone/google', requireUser, async (c) => {
  const me = c.get('caller')!;
  if (!(await getSettings()).google_phone_enabled) return c.json({ error: 'Reading phone numbers from Google is turned off.' }, 409);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown> | null;
  const token = str(body?.accessToken, 4096);
  if (!/^[\x21-\x7e]{20,}$/.test(token)) return c.json({ error: 'accessToken is required.' }, 400);
  const result = await savePhoneFromGoogle(me.uid, token);
  if (result === 'wrong_account') return c.json({ error: 'That Google account is not the one you signed in with.' }, 403);
  if (result === 'saved') await audit(me, 'PHONE_SAVED', 'userProfile', me.uid, 'Phone number read from the linked Google account.');
  return c.json({ profile: await freshProfile(me) });
});

// ─── Notifications (the bell in the top bar) ───────────────────
data.get('/notifications', requireUser, async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json(await listNotifications(c.get('caller')!.uid));
});

data.post('/notifications/seen', requireUser, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown> | null;
  const id = str(body?.id, 40);
  if (!/^ntf_[a-f0-9]{20}$/.test(id)) return c.json({ error: 'Invalid notification id.' }, 400);
  await markSeen(c.get('caller')!.uid, id);
  return c.json({ ok: true });
});

// ─── Onboarding ─────────────────────────────────────────────────────────────
// Classifies the account (personal / developer / business / institution) and
// stores its details in one transaction; onboarding_completed_at is written in
// that same transaction, so a refresh never sees a half-finished state.
// Also used later to upgrade (e.g. personal → business). Never sets an admin
// role, an organisation's verification status, or a plan.
data.post('/me/onboarding', requireUser, async (c) => {
  const me = c.get('caller')!;
  const raw = await c.req.json().catch(() => null);
  const sql = db();
  const [[current], access] = await Promise.all([sql`SELECT * FROM app_users WHERE id = ${me.uid}`, loadAccess(me.uid)]);
  if (!current) return c.json({ error: 'Account not found. Reload and try again.' }, 404);
  // Once a number is on file it can be changed but not removed.
  const result = validateOnboarding(raw, me.email, { phoneRequired: access.phoneRequired || !!current.phone });
  if (result.ok === false) return c.json({ error: result.error, field: result.field, code: 'invalid_onboarding' }, 400);
  const v = result.value;
  // Nobody makes themselves a business or institution: an administrator approves an application first.
  if (v.organization && !(await heldOrgTypes(me.uid)).includes(v.organization.category)) {
    return c.json({ error: 'An administrator must approve organisation accounts. Finish as a personal account, then apply in Settings.', field: 'accountType', code: 'approval_required' }, 403);
  }
  // Identity first, then the developer questions. Also for administrators, and for someone who was let in under another account type.
  if (v.accountType === 'developer' && !access.identity.verified) {
    return c.json({ error: 'Verify your developer identity with GitHub or GitLab first.', field: 'accountType', code: 'developer_identity_required' }, 403);
  }
  let phone = v.person.phone;
  if (phone && phone !== current.phone) {
    phone = parsePhone(phone, v.person.country);
    if (!phone) return c.json({ error: PHONE_ERROR, field: 'person.phone', code: 'invalid_onboarding' }, 400);
  }
  // null = same as the device. Left out by an older open page: keep what is saved, and the app asks later.
  const sent = (raw as { timezone?: unknown } | null)?.timezone;
  const zone = sent === null ? null : isTimeZone(sent) ? sent : undefined;
  const isPlatformAdmin = hasGlobalDataAccess(me.adminRole);
  // Account role column stays compatible with existing code: 'business' unlocks organisation tools.
  const legacyRole = current.role === 'admin' ? 'admin' : v.organization ? 'business' : 'user';

  const queries = [
    sql`UPDATE app_users SET
          first_name = ${v.person.firstName}, last_name = ${v.person.lastName},
          display_name = ${v.person.displayName}, country = ${v.person.country},
          region = ${v.person.region}, timezone = CASE WHEN ${zone === undefined} THEN timezone ELSE ${zone ?? null} END,
          region_confirmed_at = CASE WHEN ${zone === undefined} THEN region_confirmed_at ELSE COALESCE(region_confirmed_at, now()) END,
          account_type = ${v.accountType}, role = ${legacyRole},
          developer_enabled = developer_enabled OR ${v.accountType === 'developer'},
          developer_enabled_at = CASE WHEN ${v.accountType === 'developer'} AND NOT developer_enabled THEN now() ELSE developer_enabled_at END,
          developer_enabled_by = CASE WHEN ${v.accountType === 'developer'} AND NOT developer_enabled THEN 'onboarding' ELSE developer_enabled_by END,
          onboarding_completed_at = COALESCE(onboarding_completed_at, now()),
          updated_at = now()
        WHERE id = ${me.uid}`,
  ];

  if (v.developer) {
    const d = v.developer;
    queries.push(sql`
      INSERT INTO developer_profiles (user_id, developer_type, primary_role, primary_technology, intents, project_name, website_url, repository_url, expected_usage)
      VALUES (${me.uid}, ${d.developerType}, ${d.primaryRole}, ${d.primaryTechnology}, ${d.intents}, ${d.projectName}, ${d.websiteUrl}, ${d.repositoryUrl}, ${d.expectedUsage})
      ON CONFLICT (user_id) DO UPDATE SET developer_type = EXCLUDED.developer_type, primary_role = EXCLUDED.primary_role,
        primary_technology = EXCLUDED.primary_technology, intents = EXCLUDED.intents, project_name = EXCLUDED.project_name,
        website_url = EXCLUDED.website_url, repository_url = EXCLUDED.repository_url, expected_usage = EXCLUDED.expected_usage, updated_at = now()`);
  }

  let orgId: string | null = null;
  if (v.organization && v.representative) {
    const o = v.organization;
    const rep = v.representative;
    // An existing organisation this user owns, of the same category, is completed
    // in place (keeps its records and review status) instead of duplicated.
    const [existing] = await sql`
      SELECT id, name, display_name, official_domain, registration_number, verification_status FROM organizations
      WHERE owner_id = ${me.uid} AND account_category = ${o.category} ORDER BY created_at LIMIT 1`;
    if (existing && LOCKED_STATUSES.includes(String(existing.verification_status)) &&
        (existing.name !== o.legalName ||
          (existing.registration_number && existing.registration_number !== o.registrationNumber) ||
          (existing.display_name && existing.display_name !== o.displayName) ||
          (existing.official_domain && o.officialDomain && existing.official_domain !== o.officialDomain))) {
      return c.json({
        error: 'ChekueIT has already reviewed this organisation. Its names, official domain and registration number can only be changed by ChekueIT support.',
        field: 'organization.legalName',
        code: 'verified_details_locked',
      }, 409);
    }
    orgId = existing ? String(existing.id) : makeId('org');
    if (existing) {
      // A reviewed organisation keeps its reviewed details, empty ones included:
      // filling in a missing domain here would skip the review.
      queries.push(sql`
        UPDATE organizations SET
          name = CASE WHEN verification_status = ANY(${LOCKED_STATUSES}) THEN name ELSE ${o.legalName} END,
          display_name = CASE WHEN verification_status = ANY(${LOCKED_STATUSES}) THEN display_name ELSE ${o.displayName} END, org_type = ${o.orgType},
          legal_form = ${o.legalForm}, country = ${o.country}, region = ${o.region}, address = ${o.address},
          sector = ${o.sector}, contact_email = ${rep.email},
          website = CASE WHEN verification_status = ANY(${LOCKED_STATUSES}) THEN website ELSE ${o.website} END,
          official_domain = CASE WHEN verification_status = ANY(${LOCKED_STATUSES}) THEN official_domain ELSE COALESCE(${o.officialDomain}, official_domain) END,
          registration_scheme = CASE WHEN verification_status = ANY(${LOCKED_STATUSES}) THEN registration_scheme ELSE ${o.registrationScheme} END,
          registration_number = CASE WHEN verification_status = ANY(${LOCKED_STATUSES}) THEN registration_number ELSE ${o.registrationNumber} END, tax_id = ${o.taxId}, intended_uses = ${o.intendedUses}, updated_at = now()
        WHERE id = ${orgId}`);
    } else {
      queries.push(sql`
        INSERT INTO organizations (id, name, official_domain, sector, owner_id, org_type, website, contact_email, account_category,
          display_name, legal_form, country, region, address, registration_scheme, registration_number, tax_id, intended_uses)
        VALUES (${orgId}, ${o.legalName}, ${o.officialDomain}, ${o.sector}, ${me.uid}, ${o.orgType}, ${o.website}, ${rep.email}, ${o.category},
          ${o.displayName}, ${o.legalForm}, ${o.country}, ${o.region}, ${o.address}, ${o.registrationScheme}, ${o.registrationNumber}, ${o.taxId}, ${o.intendedUses})`);
      queries.push(sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${orgId}, ${me.uid}, ${me.email}, 'owner')`);
    }
    queries.push(sql`
      INSERT INTO organization_representatives (org_id, user_id, full_name, job_title, email, phone)
      VALUES (${orgId}, ${me.uid}, ${rep.fullName}, ${rep.jobTitle}, ${rep.email}, ${rep.phone})
      ON CONFLICT (org_id) DO UPDATE SET user_id = EXCLUDED.user_id, full_name = EXCLUDED.full_name, job_title = EXCLUDED.job_title,
        email = EXCLUDED.email, phone = EXCLUDED.phone, updated_at = now()`);
    if (o.category === 'institution') {
      queries.push(sql`
        INSERT INTO institution_profiles (org_id, category, accreditation_number, accreditation_authority, official_email_domain)
        VALUES (${orgId}, ${o.institutionCategory}, ${o.registrationNumber}, ${o.accreditationAuthority}, ${o.officialEmailDomain})
        ON CONFLICT (org_id) DO UPDATE SET category = EXCLUDED.category, accreditation_number = EXCLUDED.accreditation_number,
          accreditation_authority = EXCLUDED.accreditation_authority, official_email_domain = EXCLUDED.official_email_domain, updated_at = now()`);
    }
    queries.push(sql`UPDATE app_users SET org_id = ${orgId} WHERE id = ${me.uid}`);
  }

  if (phone && phone !== current.phone) queries.push(saveTypedPhone(me.uid, phone));
  await sql.transaction(queries);
  await audit(
    me,
    current.onboarding_completed_at ? 'ACCOUNT_TYPE_UPDATED' : 'ONBOARDING_COMPLETED',
    'userProfile',
    me.uid,
    `Account set up as ${v.accountType}${orgId ? ` (organisation ${orgId}, awaiting review unless already verified)` : ''}.${isPlatformAdmin ? ' Administrator account.' : ''}`
  );

  // Welcome email, once per account type, after the response (never delays or fails setup).
  const settings = await getSettings();
  const mail = welcomeEmail({
    accountType: v.accountType,
    firstName: v.person.firstName,
    appUrl: linkOrigin(c.req.url),
    organizationName: v.organization?.displayName ?? null,
    supportEmail: settings.support_email || null,
  });
  const send = sendEmail({ dedupeKey: `welcome:${me.uid}:${v.accountType}`, kind: `welcome_${v.accountType}`, userId: me.uid, to: me.email, ...mail })
    .then((r) => {
      if (r.status !== 'sent' && r.status !== 'duplicate') console.warn(`[email] welcome ${r.status}: ${r.reason}`);
    })
    .catch((err) => console.error('[email] welcome failed:', err));
  try {
    c.executionCtx.waitUntil(send);
  } catch {
    await send; // no execution context (local tooling): finish inline
  }

  const [row] = await sql`SELECT * FROM app_users WHERE id = ${me.uid}`;
  const { features, developerVerified, identity, onboardingRequired } = await loadAccess(me.uid);
  return c.json({ profile: profileOut(row, { ...me, features, developerVerified, identity }, await onboardingFor(row, me.uid, onboardingRequired)), orgId });
});

// Self-service developer tools. Turning them off keeps keys and webhooks but
// they stop working (resolveApiKey checks the flag); turning on restores them.
/** In-app checks used this month against the plan's limit. Staff with any admin role are never limited (same rule as /api/analyze). */
data.get('/me/usage', requireUser, async (c) => {
  const me = c.get('caller')!;
  const [usage, team, sentry, historyDays] = await Promise.all([appUsageFor(me.uid), teamUsageFor(me.uid), sentryUsageFor(me.uid, me.adminRole !== null), historyDaysFor(me.uid)]);
  // Saved reports the plan does not show. They are kept, and come back with a longer plan.
  const [hidden] = historyDays === null || me.adminRole !== null ? [] : await db()`
    SELECT (SELECT count(*) FROM verifications WHERE owner_id = ${me.uid} AND created_at <= now() - make_interval(days => ${historyDays}::int))
         + (SELECT count(*) FROM agreement_analyses WHERE owner_id = ${me.uid} AND created_at <= now() - make_interval(days => ${historyDays}::int)) AS n`;
  const hiddenReports = Number(hidden?.n ?? 0);
  return c.json({ ...usage, team, sentry, historyDays: me.adminRole !== null ? null : historyDays, hiddenReports, unlimited: usage.limit === null || me.adminRole !== null });
});

/** Asked before someone shortens how long their reports are kept. */
data.get('/me/reports-older-than', requireUser, async (c) => {
  const days = Number(c.req.query('days'));
  if (!Number.isInteger(days) || days < 1 || days > 3650) return c.json({ error: 'days must be 1-3650.' }, 400);
  return c.json({ count: await reportsOlderThan(c.get('caller')!.uid, days) });
});

data.post('/me/developer', requireUser, async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof body.enabled !== 'boolean') return c.json({ error: 'enabled must be true or false.' }, 400);
  const sql = db();
  const [row] = await sql`
    UPDATE app_users SET developer_enabled = ${body.enabled},
      developer_enabled_at = CASE WHEN ${body.enabled} THEN now() ELSE developer_enabled_at END,
      developer_enabled_by = CASE WHEN ${body.enabled} THEN ${me.uid} ELSE developer_enabled_by END,
      updated_at = now()
    WHERE id = ${me.uid} RETURNING *`;
  if (!row) return c.json({ error: 'Account not found. Reload and try again.' }, 404);
  await audit(
    me,
    body.enabled ? 'DEVELOPER_TOOLS_ENABLED' : 'DEVELOPER_TOOLS_DISABLED',
    'userProfile',
    me.uid,
    body.enabled ? 'Turned on developer tools.' : 'Turned off developer tools. Existing API keys stop working until they are turned back on.'
  );
  const { features, developerVerified, identity } = await loadAccess(me.uid);
  return c.json({ profile: profileOut(row, { ...me, features, developerVerified, identity }) });
});

data.patch('/me', requireUser, async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const sql = db();
  const changed: string[] = [];

  let displayName: string | null = null;
  if (body.displayName !== undefined) {
    displayName = str(body.displayName, 120);
    if (!displayName) return c.json({ error: 'Display name is required.' }, 400);
    changed.push('displayName');
  }
  // Account type changes go through POST /me/onboarding (complete, validated, audited).
  const role: string | null = null;
  if (body.role !== undefined) return c.json({ error: 'Change your account type from Settings → How you use ChekueIT.' }, 400);
  let retention: number | null = null;
  if (body.retentionDays !== undefined) {
    retention = body.retentionDays === null ? null : Number(body.retentionDays);
    if (retention !== null && (!Number.isInteger(retention) || retention < 1 || retention > 3650)) {
      return c.json({ error: 'Retention must be 1-3650 days.' }, 400);
    }
    changed.push('retentionDays');
  }
  let orgId: string | null = null;
  if (body.orgId !== undefined) {
    orgId = str(body.orgId, 128);
    if (orgId) {
      const ok = await sql`SELECT 1 FROM organization_members WHERE org_id = ${orgId} AND user_id = ${me.uid} AND suspended_at IS NULL`;
      if (!ok.length) return c.json({ error: 'You are not a member of that organization.' }, 403);
    }
    changed.push('orgId');
  }

  await sql`UPDATE app_users SET
      display_name = COALESCE(${displayName}, display_name),
      role = CASE WHEN role = 'admin' THEN role ELSE COALESCE(${role}, role) END,
      retention_days = CASE WHEN ${body.retentionDays !== undefined}::boolean THEN ${retention}::int ELSE retention_days END,
      updated_at = now()
    WHERE id = ${me.uid}`;
  if (orgId !== null) {
    await sql`UPDATE app_users SET org_id = ${orgId || null} WHERE id = ${me.uid}`;
  }

  if (body.audit === true && changed.length) {
    await audit(me, 'USER_SETTINGS_UPDATED', 'userProfile', me.uid, `Updated account preferences (${changed.join(', ')}).`);
  }
  return c.json({ ok: true });
});

// ─── Audit logs ─────────────────────────────────────────────────────────────

// Clients may only record session events about themselves. Everything else
// (verifications, keys, orgs, alerts) is audited server-side by the route that
// performs the action, so entries cannot be forged.
const CLIENT_AUDIT_EVENTS: Record<string, string> = {
  USER_LOGIN: 'Authenticated session established via Neon Auth.',
  USER_LOGOUT: 'User signed out of authenticated ChekueIT session.',
};

data.post('/audit-logs', requireUser, async (c) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = str(b.action, 100);
  const details = CLIENT_AUDIT_EVENTS[action];
  if (!details) return c.json({ error: 'Unsupported audit event.' }, 400);
  await audit(me, action, 'userSession', me.uid, details);
  return c.json({ ok: true });
});

data.get('/audit-logs', requireUser, async (c) => {
  const me = c.get('caller')!;
  const requested = Number(c.req.query('limit'));
  // Personal only, admins included. Everyone's events are at /api/admin/activity,
  // which needs an unlocked admin session.
  const lim = Math.min(Number.isInteger(requested) && requested > 0 ? requested : 60, 500);
  const rows = await db()`SELECT * FROM audit_logs WHERE actor_id = ${me.uid} ORDER BY created_at DESC LIMIT ${lim}`;
  return c.json({
    logs: rows.map((r) => ({
      id: r.id,
      actorUid: r.actor_id,
      actorEmail: r.actor_email,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      details: r.details,
      createdAtIso: iso(r.created_at),
    })),
  });
});

// ─── Verifications ──────────────────────────────────────────────────────────

export function verificationOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    referenceId: r.reference_id,
    ownerUid: r.owner_id,
    orgId: r.org_id || undefined,
    type: r.type,
    subjectTitle: r.subject_title,
    riskScore: Number(r.risk_score),
    riskClassification: r.risk_classification,
    verificationStatus: r.verification_status,
    summary: r.summary,
    reportPayload: r.report_payload,
    createdAtIso: iso(r.created_at),
  };
}

export const listVerifications = async (c: Context<DataEnv>) => {
  const me = c.get('caller')!;
  // Always the caller's own checks. Admins see other users' activity only in
  // the Administration panel (/api/admin/verifications), never in their own History.
  const sql = db();
  const from = readCursor(c.req.query('before'));
  if (!from) return c.json({ error: 'Invalid page. Reload your history.' }, 400);
  const days = me.adminRole !== null ? null : await historyDaysFor(me.uid);
  // Reports older than the plan shows stay saved (see /me/usage).
  const { page, last, next } = splitPage(await sql`
    SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM verifications
    WHERE owner_id = ${me.uid} AND (${days}::int IS NULL OR created_at > now() - make_interval(days => ${days}::int))
      AND (created_at, id) < (${from.at}::timestamptz, ${from.id})
    ORDER BY created_at DESC, id DESC LIMIT ${PAGE + 1}`);
  // The first page also carries older risky checks, so they can still be reported (same rule as src/lib/reportDraft.ts).
  const risky = c.req.query('before') || !last ? [] : await sql`
    SELECT * FROM verifications
    WHERE owner_id = ${me.uid} AND (${days}::int IS NULL OR created_at > now() - make_interval(days => ${days}::int))
      AND (created_at, id) < (${last.at}::timestamptz, ${last.id})
      AND (verification_status IN ('SUSPICIOUS', 'HIGH RISK') OR risk_score >= 60 OR risk_classification IN ('High Risk', 'Critical Risk'))
    ORDER BY created_at DESC, id DESC LIMIT 300`;
  return c.json({ verifications: [...page, ...risky].map(verificationOut), next });
};
data.get('/verifications', requireUser, listVerifications);

/** Saves a server-signed report to the caller's history. Also used by Browser Guard. */
export const saveVerification = async (c: Context<DataEnv>) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as {
    type?: string;
    subjectTitle?: string;
    orgId?: string;
    report?: Record<string, unknown>;
  };
  const r = b.report;
  if (!r || typeof r !== 'object' || !TYPES.includes(String(b.type))) {
    return c.json({ error: 'A verification type and report are required.' }, 400);
  }
  // Only reports produced (and signed) by the analysis endpoints may enter
  // history; otherwise a client could fabricate results and security alerts.
  if (!verifyReportSignature(r)) {
    return c.json({ error: 'Report signature is missing or invalid. Run the check again.' }, 400);
  }
  const orgId = await permittedOrgId(me, b.orgId);
  const referenceId = str(r.referenceId, 64);
  const subjectTitle = str(b.subjectTitle, 240) || 'Verification Report';
  const summary = str(r.summary, 2000) || '-';
  const riskScore = Number(r.riskScore);
  if (
    !len(referenceId, 4, 64) ||
    !(riskScore >= 0 && riskScore <= 100) ||
    !CLASSIFICATIONS.includes(String(r.riskClassification)) ||
    !STATUSES.includes(String(r.verificationStatus))
  ) {
    return c.json({ error: 'Report payload is invalid.' }, 400);
  }
  const id = makeId('ver');
  const sql = db();
  const [row] = await sql`
    INSERT INTO verifications (id, reference_id, owner_id, org_id, type, subject_title, risk_score,
      risk_classification, verification_status, summary, report_payload)
    VALUES (${id}, ${referenceId}, ${me.uid}, ${orgId}, ${b.type}, ${subjectTitle}, ${riskScore},
      ${r.riskClassification}, ${r.verificationStatus}, ${summary}, ${JSON.stringify(r)}::jsonb)
    RETURNING *`;

  const type = String(b.type).toUpperCase();
  await audit(me, `VERIFY_${type}`, 'verification', id,
    `${referenceId}: ${r.verificationStatus} (${riskScore}/100) for ${subjectTitle.slice(0, 100)}`);
  if (r.verificationStatus === 'HIGH RISK' || riskScore >= 60) {
    await audit(me, 'SECURITY_ALERT_TRIGGERED', 'securityAlert', id,
      `[${r.riskClassification}] ${referenceId} (${riskScore}/100) flagged on ${type} scan: ${subjectTitle.slice(0, 120)}`);
  }
  return c.json({ verification: verificationOut(row) });
};
data.post('/verifications', requireUser, saveVerification);

data.delete('/verifications/:id', requireUser, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  const sql = db();
  const rows = await sql`DELETE FROM verifications WHERE id = ${id} AND owner_id = ${me.uid} RETURNING id`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  return c.json({ ok: true });
});

// ─── Organizations & authoritative records ──────────────────────────────────

/** Types that are institutions; the others are businesses. Same rule as onboarding. */
const INSTITUTION_TYPES = [...new Set(Object.values(ORG_TYPE_FOR_INSTITUTION))];
export const ORG_TYPES = [
  'business', 'company', 'financial_institution', 'recruitment_agency',
  'professional_body', 'government', 'educational_institution', 'other',
];

export function orgOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    officialDomain: r.official_domain,
    sector: r.sector,
    orgType: r.org_type,
    verificationStatus: r.verification_status,
    website: r.website || undefined,
    contactEmail: r.contact_email || undefined,
    reviewReason: r.review_reason || undefined,
    reviewedAtIso: r.reviewed_at ? iso(r.reviewed_at) : undefined,
    updatedAtIso: r.updated_at ? iso(r.updated_at) : undefined,
    ownerUid: r.owner_id,
    createdAtIso: iso(r.created_at),
    accountCategory: (r.account_category as string) ?? 'business',
    displayName: (r.display_name as string | null) ?? undefined,
    legalForm: (r.legal_form as string | null) ?? undefined,
    country: (r.country as string | null) ?? undefined,
    region: (r.region as string | null) ?? undefined,
    address: (r.address as string | null) ?? undefined,
    registrationScheme: (r.registration_scheme as string | null) ?? undefined,
    registrationNumber: (r.registration_number as string | null) ?? undefined,
    taxId: (r.tax_id as string | null) ?? undefined,
    intendedUses: (r.intended_uses as string[] | null) ?? [],
    publicCheck: r.public_check === true,
    /** The logo the public sees, and one that waits for ChekueIT. */
    logoId: (r.logo_id as string | null) ?? undefined,
    logoWaitingId: (r.logo_waiting_id as string | null) ?? undefined,
    logoWaitingSinceIso: r.logo_waiting_since ? iso(r.logo_waiting_since) : undefined,
    logoRefusedReason: (r.logo_refused_reason as string | null) ?? undefined,
    description: (r.description as string | null) ?? undefined,
    /** When the organisation proved that it controls its present official domain. */
    websiteProvedAtIso: r.website_proved_at && r.website_proved_domain === r.official_domain ? iso(r.website_proved_at) : undefined,
    /** The owner asked ChekueIT to lift the suspension and waits for an answer. */
    reinstatementRequestedAtIso: r.reinstatement_requested_at ? iso(r.reinstatement_requested_at) : undefined,
  };
}

data.get('/organizations', requireUser, requireFeature('organization'), async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  // Organisations the caller owns or belongs to; admins review everyone's in the Administration panel.
  const rows = await sql`
    SELECT o.*, CASE WHEN o.owner_id = ${me.uid} THEN 'owner' ELSE m.member_role END AS my_role
    FROM organizations o LEFT JOIN organization_members m ON m.org_id = o.id AND m.user_id = ${me.uid} AND m.suspended_at IS NULL
    WHERE o.owner_id = ${me.uid} OR m.user_id IS NOT NULL
    ORDER BY (o.owner_id = ${me.uid}) DESC, o.created_at DESC LIMIT 25`;
  // Teams that paused this person: only the name, so they know why it is gone and can leave.
  const paused = await sql`SELECT o.id, COALESCE(o.display_name, o.name) AS name FROM organization_members m JOIN organizations o ON o.id = m.org_id
    WHERE m.user_id = ${me.uid} AND m.suspended_at IS NOT NULL ORDER BY m.suspended_at DESC LIMIT 25`;
  return c.json({ organizations: rows.map((r) => ({ ...orgOut(r), role: r.my_role })), paused });
});

data.post('/organizations', requireUser, requireFeature('organization'), async (c) => {
  const me = c.get('caller')!;
  // Team members use an organisation without being one: their own needs an approved application.
  if (!me.isAdmin && !(await db()`SELECT 1 FROM app_users WHERE id = ${me.uid} AND role = 'business'`).length) {
    return c.json({ error: 'Apply for an organisation account in Settings first. An administrator reviews every application.', code: 'approval_required' }, 403);
  }
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = str(b.name, 140);
  const domain = str(b.officialDomain, 253).toLowerCase();
  const sector = str(b.sector, 80);
  if (!len(name, 2, 140) || !len(domain, 3, 253) || !len(sector, 2, 80)) {
    return c.json({ error: 'Name, official domain and sector are required.' }, 400);
  }
  if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return c.json({ error: 'Official domain must be a valid domain name, e.g. unilorin.edu.ng.' }, 400);
  }
  const orgType = ORG_TYPES.includes(String(b.orgType)) ? String(b.orgType) : 'business';
  const website = str(b.website, 253) || null;
  const contactEmail = str(b.contactEmail, 254).toLowerCase() || null;
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    return c.json({ error: 'Contact email is invalid.' }, 400);
  }
  const id = makeId('org');
  const sql = db();
  // New organisations are 'pending' until a platform admin verifies them; only
  // verified issuers can register records that confirm documents.
  const [rows] = await sql.transaction([
    sql`INSERT INTO organizations (id, name, official_domain, sector, owner_id, org_type, account_category, website, contact_email)
        VALUES (${id}, ${name}, ${domain}, ${sector}, ${me.uid}, ${orgType}, ${INSTITUTION_TYPES.includes(orgType) ? 'institution' : 'business'}, ${website}, ${contactEmail}) RETURNING *`,
    sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${id}, ${me.uid}, ${me.email}, 'owner')`,
    sql`UPDATE app_users SET org_id = ${id}, updated_at = now() WHERE id = ${me.uid}`,
  ]);
  await audit(me, 'ORG_CREATED', 'organization', id, `Submitted organization "${name}" (${domain}) for verification.`, id);
  return c.json({ organization: orgOut(rows[0]) });
});

// Issued documents, team, settings, activity and batches: orgRoutes.ts.

// ─── Developer API keys ─────────────────────────────────────────────────────
// Keys belong to a user, optionally on behalf of an organisation they own.
// Organisation owners can see and revoke every key issued for their org.

function keyOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    ownerUid: r.owner_id,
    ownerEmail: (r.owner_email as string | undefined) ?? undefined,
    orgId: r.org_id || undefined,
    name: r.name,
    appName: r.app_name ?? null,
    description: r.description ?? null,
    keyPrefix: r.key_prefix,
    environment: r.environment,
    scopes: r.scopes ?? [],
    status: r.status,
    usageCount: Number(r.usage_count),
    /** Countries the key was used from, latest first. */
    places: (r.places as unknown[] | null) ?? [],
    requests30d: r.requests_30d !== undefined ? Number(r.requests_30d) : undefined,
    expiresAtIso: r.expires_at ? iso(r.expires_at) : null,
    revokedAtIso: r.revoked_at ? iso(r.revoked_at) : null,
    rotatedFrom: r.rotated_from ?? null,
    createdAtIso: iso(r.created_at),
    lastUsedAtIso: r.last_used_at ? iso(r.last_used_at) : null,
  };
}

/** Keys the caller manages: their own, plus keys of organisations they own. */
async function manageableKey(me: Caller, id: string) {
  const sql = db();
  const [row] = await sql`
    SELECT k.* FROM api_keys k
    WHERE k.id = ${id} AND (k.owner_id = ${me.uid} OR k.org_id IN (
      SELECT org_id FROM organization_members WHERE user_id = ${me.uid} AND member_role = 'owner'))`;
  return row ?? null;
}

data.get('/api-keys', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const rows = await sql`
    SELECT k.*, u.email AS owner_email,
           (SELECT count(*) FROM api_requests r WHERE r.key_id = k.id AND r.created_at > now() - interval '30 days') AS requests_30d,
           (SELECT json_agg(json_build_object('country', p.country, 'lastIp', p.last_ip, 'lastSeenAtIso', p.last_seen_at, 'requests', p.requests) ORDER BY p.last_seen_at DESC)
              FROM api_key_places p WHERE p.key_id = k.id) AS places
    FROM api_keys k JOIN app_users u ON u.id = k.owner_id
    WHERE k.owner_id = ${me.uid} OR k.org_id IN (
      SELECT org_id FROM organization_members WHERE user_id = ${me.uid} AND member_role = 'owner')
    ORDER BY k.created_at DESC LIMIT 200`;
  return c.json({ keys: rows.map(keyOut), scopes: API_SCOPES.map((s) => ({ id: s, description: SCOPE_DESCRIPTIONS[s] })), termsAccepted: await acceptedApiTerms(me.uid) });
});

const acceptedApiTerms = async (uid: string) =>
  (await db()`SELECT 1 FROM api_terms_acceptances WHERE user_id = ${uid} AND version = ${API_TERMS_VERSION}`).length > 0;

async function issueKey(
  me: Caller,
  opts: { name: string; description: string | null; appName: string | null; environment: ApiEnvironment; scopes: string[]; orgId: string | null; expiresAt: string | null; rotatedFrom: string | null },
  /** Active keys the plan allows. A rotation replaces a key, so it is not counted. */
  max: number | null = null
) {
  const { secret, prefix, hash } = generateApiKey(opts.environment);
  const id = makeId('key');
  const sql = db();
  // The old key ends in the same statement, so two rotations at once make one new key.
  // Counted and saved behind one lock, so several requests at once cannot pass the limit.
  const [, [row]] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended('api-keys:' || ${me.uid}, 0))`,
    sql`
    WITH old AS (UPDATE api_keys SET status = 'revoked', revoked_at = now() WHERE id = ${opts.rotatedFrom}::text AND status = 'active' RETURNING id)
    INSERT INTO api_keys (id, owner_id, org_id, name, app_name, key_prefix, key_hash, environment, scopes, expires_at, rotated_from, created_by, description)
    SELECT ${id}, ${me.uid}, ${opts.orgId}, ${opts.name}, ${opts.appName}, ${prefix}, ${hash}, ${opts.environment}, ${opts.scopes}::text[],
           ${opts.expiresAt}::timestamptz, ${opts.rotatedFrom}, ${me.uid}, ${opts.description}
    WHERE EXISTS (SELECT 1 FROM old) OR (${opts.rotatedFrom}::text IS NULL
      AND (SELECT count(*) FROM api_keys WHERE owner_id = ${me.uid} AND status = 'active') < ${max ?? 0}::int)
    RETURNING *`,
  ]);
  return row ? { row, secret } : null;
}

// The raw secret is generated here and returned once; only its SHA-256 is stored.
data.post('/api-keys', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = str(b.name, 100);
  if (!len(name, 2, 100)) return c.json({ error: 'Key name must be 2-100 characters.' }, 400);
  const environment: ApiEnvironment = b.environment === 'live' ? 'live' : 'test';
  const scopes = Array.isArray(b.scopes) ? [...new Set(b.scopes.map(String))] : [...API_SCOPES];
  if (!scopes.length || scopes.some((s) => !isApiScope(s))) return c.json({ error: 'Choose at least one valid scope.' }, 400);
  let expiresAt: string | null = null;
  if (b.expiresInDays !== undefined && b.expiresInDays !== null && b.expiresInDays !== '') {
    const days = Number(b.expiresInDays);
    if (!Number.isInteger(days) || days < 1 || days > 730) return c.json({ error: 'Expiry must be 1-730 days.' }, 400);
    expiresAt = new Date(Date.now() + days * 86400_000).toISOString();
  }
  const appName = str(b.appName, 80) || null;
  // An organisation key reads every API check of the organisation, so viewers cannot make one.
  const orgId = await permittedOrgId(me, b.orgId, KEY_ROLES);
  if (b.orgId && !orgId) return c.json({ error: 'Only the owner or an analyst of an organisation that is not suspended can do this.' }, 403);
  const sql = db();
  if (b.acceptTerms === true) await sql`INSERT INTO api_terms_acceptances (user_id, version) VALUES (${me.uid}, ${API_TERMS_VERSION}) ON CONFLICT DO NOTHING`;
  else if (!(await acceptedApiTerms(me.uid))) return c.json({ error: 'Accept the API terms before you create a key.', code: 'api_terms' }, 409);
  const plan = await planFor(me.uid);
  if (plan.maxKeys === 0) return c.json({ error: `The ${plan.name} plan has no API keys. Choose a developer or organisation plan to use the API.`, code: 'plan_limit' }, 409);
  if (environment === 'live' && plan.liveMonthlyQuota === 0) return c.json({ error: `The ${plan.name} plan is for testing only. Create a sandbox key, or upgrade for live keys.`, code: 'plan_limit' }, 409);
  const access = await sql`SELECT access FROM api_accounts WHERE user_id = ${me.uid}`;
  if (access[0]?.access === 'suspended') return c.json({ error: 'API access is suspended for this account.' }, 403);
  const issued = await issueKey(me, { name, description: str(b.description, 200) || null, appName, environment, scopes, orgId, expiresAt, rotatedFrom: null }, plan.maxKeys);
  if (!issued) return c.json({ error: `Your plan allows ${plan.maxKeys} active key${plan.maxKeys === 1 ? '' : 's'}. Revoke one first, or upgrade.` }, 409);
  const { row, secret } = issued;
  await audit(me, 'API_KEY_CREATED', 'apiKey', String(row.id), `Issued ${environment} API key "${name}" (${row.key_prefix}...) with scopes ${scopes.join(', ')}.`);
  return c.json({ record: keyOut(row), rawSecret: secret });
});

/** The name and note only: permissions and the end date of a key never change. */
data.patch('/api-keys/:id', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = str(b.name, 100);
  if (!len(name, 2, 100)) return c.json({ error: 'Key name must be 2-100 characters.' }, 400);
  const old = await manageableKey(me, id);
  if (!old) return c.json({ error: 'Not found.' }, 404);
  const [row] = await db()`UPDATE api_keys SET name = ${name}, description = ${str(b.description, 200) || null} WHERE id = ${id} RETURNING *`;
  await audit(me, 'API_KEY_RENAMED', 'apiKey', id, `Changed the name or note of API key "${old.name}" (${old.key_prefix}...), now "${name}".`);
  return c.json({ record: keyOut(row) });
});

/** The same end date, or, for a key that has already ended, the same length of time again. */
function renewedExpiry(old: Record<string, unknown>): string | null {
  if (!old.expires_at) return null;
  const end = new Date(old.expires_at as string).getTime();
  if (end > Date.now()) return iso(old.expires_at);
  return new Date(Date.now() + Math.max(86400_000, end - new Date(old.created_at as string).getTime())).toISOString();
}

/** Rotation: a new key with the same settings; the old one stops working now. */
data.post('/api-keys/:id/rotate', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  const old = await manageableKey(me, id);
  if (!old || old.status !== 'active') return c.json({ error: 'Active key not found.' }, 404);
  const issued = await issueKey(me, {
    name: String(old.name),
    description: (old.description as string | null) ?? null,
    appName: (old.app_name as string | null) ?? null,
    environment: old.environment as ApiEnvironment,
    scopes: (old.scopes as string[]) ?? [],
    orgId: (old.org_id as string | null) ?? null,
    expiresAt: renewedExpiry(old),
    rotatedFrom: id,
  });
  if (!issued) return c.json({ error: 'Active key not found.' }, 404);
  const { row, secret } = issued;
  await audit(me, 'API_KEY_ROTATED', 'apiKey', id, `Rotated API key "${old.name}" (${old.key_prefix}...) to ${row.key_prefix}....`);
  return c.json({ record: keyOut(row), rawSecret: secret });
});

data.post('/api-keys/:id/revoke', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  const key = await manageableKey(me, id);
  if (!key) return c.json({ error: 'Not found.' }, 404);
  const sql = db();
  await sql`UPDATE api_keys SET status = 'revoked', revoked_at = COALESCE(revoked_at, now()) WHERE id = ${id}`;
  await audit(me, 'API_KEY_REVOKED', 'apiKey', id, `Revoked API key "${key.name}" (${key.key_prefix}...).`);
  return c.json({ ok: true });
});

// ─── Developer dashboard: usage, request log, webhooks ─────────────────────

data.get('/developer/overview', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const env: ApiEnvironment = c.req.query('environment') === 'live' ? 'live' : 'test';
  const sql = db();
  const plan = await planFor(me.uid);
  const period = await usageWindow(me.uid);
  const start = period.start.toISOString();
  const [[totals], byEndpoint, errors, daily, recent, [wh], [keys]] = await Promise.all([
    sql`SELECT count(*)::int AS requests, count(*) FILTER (WHERE status_code < 400)::int AS succeeded,
               count(*) FILTER (WHERE status_code >= 400)::int AS failed, count(*) FILTER (WHERE billable)::int AS billable,
               COALESCE(round(avg(duration_ms)), 0)::int AS avg_ms
        FROM api_requests WHERE owner_id = ${me.uid} AND environment = ${env} AND status_code <> 102 AND created_at >= ${start}`,
    sql`SELECT endpoint, count(*)::int AS requests, COALESCE(round(avg(duration_ms)), 0)::int AS avg_ms
        FROM api_requests WHERE owner_id = ${me.uid} AND environment = ${env} AND status_code <> 102 AND created_at >= ${start}
        GROUP BY endpoint ORDER BY requests DESC LIMIT 12`,
    sql`SELECT COALESCE(error_code, 'HTTP_' || status_code) AS code, count(*)::int AS n
        FROM api_requests WHERE owner_id = ${me.uid} AND environment = ${env} AND status_code >= 400 AND created_at >= ${start}
        GROUP BY 1 ORDER BY n DESC LIMIT 10`,
    sql`SELECT to_char(d, 'YYYY-MM-DD') AS day,
               (SELECT count(*)::int FROM api_requests r WHERE r.owner_id = ${me.uid} AND r.environment = ${env}
                  AND r.created_at >= d AND r.created_at < d + interval '1 day') AS requests,
               (SELECT count(*)::int FROM api_requests r WHERE r.owner_id = ${me.uid} AND r.environment = ${env}
                  AND r.status_code >= 400 AND r.created_at >= d AND r.created_at < d + interval '1 day') AS failed
        FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') AS d ORDER BY d`,
    sql`SELECT r.id, r.method, r.endpoint, r.status_code, r.error_code, r.duration_ms, r.verification_id, r.created_at, k.key_prefix
        FROM api_requests r LEFT JOIN api_keys k ON k.id = r.key_id
        WHERE r.owner_id = ${me.uid} AND r.environment = ${env} AND r.status_code <> 102 ORDER BY r.created_at DESC LIMIT 50`,
    sql`SELECT count(*) FILTER (WHERE d.status = 'succeeded')::int AS succeeded, count(*) FILTER (WHERE d.status = 'failed')::int AS failed,
               count(*) FILTER (WHERE d.status = 'pending')::int AS pending
        FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
        WHERE d.owner_id = ${me.uid} AND e.environment = ${env} AND d.created_at >= ${start}`,
    sql`SELECT count(*) FILTER (WHERE status = 'active')::int AS active FROM api_keys WHERE owner_id = ${me.uid} AND environment = ${env}`,
  ]);
  const quota = env === 'live' ? plan.liveMonthlyQuota : plan.testMonthlyQuota;
  return c.json({
    environment: env,
    plan: { ...plan },
    period: { start, end: period.end.toISOString() },
    quota: { limit: quota, used: totals.billable, remaining: Math.max(0, quota - totals.billable) },
    totals,
    byEndpoint,
    errors,
    daily,
    recent: recent.map((r) => ({
      id: r.id,
      method: r.method,
      endpoint: r.endpoint,
      statusCode: r.status_code,
      errorCode: r.error_code,
      durationMs: r.duration_ms,
      verificationId: r.verification_id,
      keyPrefix: r.key_prefix,
      createdAtIso: iso(r.created_at),
    })),
    webhooks: wh,
    activeKeys: keys.active,
  });
});

export function deliveryOut(d: Record<string, unknown>) {
  return {
    id: d.id,
    endpointId: d.endpoint_id,
    event: d.event,
    status: d.status,
    attempts: d.attempts,
    lastStatusCode: d.last_status_code,
    lastError: d.last_error,
    lastDurationMs: d.last_duration_ms,
    nextAttemptAtIso: d.next_attempt_at ? iso(d.next_attempt_at) : null,
    createdAtIso: iso(d.created_at),
    deliveredAtIso: d.delivered_at ? iso(d.delivered_at) : null,
  };
}

export function webhookOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    url: r.url,
    description: r.description ?? null,
    events: r.events,
    environment: r.environment,
    status: r.status,
    disabledReason: r.disabled_reason ?? null,
    secretPrefix: r.secret_prefix,
    /** Set while the secret before this one still works. */
    oldSecretUntilIso: r.previous_secret_expires_at && new Date(r.previous_secret_expires_at as string) > new Date() ? iso(r.previous_secret_expires_at) : null,
    createdAtIso: iso(r.created_at),
  };
}

data.get('/developer/webhooks', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const [endpoints, deliveries] = await Promise.all([
    sql`SELECT * FROM webhook_endpoints WHERE owner_id = ${me.uid} ORDER BY created_at DESC`,
    sql`SELECT d.id, d.endpoint_id, d.event, d.status, d.attempts, d.last_status_code, d.last_error, d.last_duration_ms,
               d.next_attempt_at, d.created_at, d.delivered_at
        FROM webhook_deliveries d WHERE d.owner_id = ${me.uid} ORDER BY d.created_at DESC LIMIT 50`,
  ]);
  return c.json({
    endpoints: endpoints.map(webhookOut),
    deliveries: deliveries.map(deliveryOut),
    events: WEBHOOK_EVENTS.map((e) => ({ id: e, description: EVENT_DESCRIPTIONS[e] })),
  });
});

data.post('/developer/webhooks', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const check = await validateWebhookUrl(b.url);
  if (check.ok === false) return c.json({ error: check.error }, 400);
  const events = Array.isArray(b.events) ? [...new Set(b.events.map(String))] : [];
  if (!events.length || events.some((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e))) return c.json({ error: 'Choose at least one event.' }, 400);
  const environment: ApiEnvironment = b.environment === 'live' ? 'live' : 'test';
  const plan = await planFor(me.uid);
  const added = await addWebhook({ ownerId: me.uid, orgId: null, environment, url: check.url, description: str(b.description, 200) || null, events }, plan.maxWebhooks);
  if (!added) return c.json({ error: plan.maxWebhooks === 0 ? `The ${plan.name} plan has no webhooks. Upgrade to add one.` : `Your plan allows ${plan.maxWebhooks} webhook endpoint${plan.maxWebhooks === 1 ? '' : 's'}.` }, 409);
  await audit(me, 'WEBHOOK_CREATED', 'webhook', String(added.row.id), `Added ${environment} webhook ${check.url.slice(0, 200)}.`);
  return c.json({ endpoint: webhookOut(added.row), secret: added.secret });
});

data.post('/developer/webhooks/:id/enable', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const sql = db();
  const rows = await sql`UPDATE webhook_endpoints SET status = 'active', disabled_reason = NULL, consecutive_failures = 0, updated_at = now()
                         WHERE id = ${id} AND owner_id = ${me.uid} RETURNING *`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  return c.json({ endpoint: webhookOut(rows[0]) });
});

data.post('/developer/webhooks/:id/disable', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const sql = db();
  const rows = await sql`UPDATE webhook_endpoints SET status = 'disabled', disabled_reason = 'Disabled by you.', updated_at = now()
                         WHERE id = ${id} AND owner_id = ${me.uid} RETURNING *`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  return c.json({ endpoint: webhookOut(rows[0]) });
});

data.delete('/developer/webhooks/:id', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const sql = db();
  const rows = await sql`DELETE FROM webhook_endpoints WHERE id = ${id} AND owner_id = ${me.uid} RETURNING url`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  await audit(me, 'WEBHOOK_DELETED', 'webhook', id, `Removed webhook ${String(rows[0].url).slice(0, 200)}.`);
  return c.json({ ok: true });
});

data.post('/developer/webhooks/:id/test', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const sql = db();
  const [ep] = await sql`SELECT id, environment FROM webhook_endpoints WHERE id = ${id} AND owner_id = ${me.uid}`;
  if (!ep) return c.json({ error: 'Not found.' }, 404);
  const [deliveryId] = await enqueueEvent(me.uid, ep.environment as ApiEnvironment, 'webhook.test', { message: 'Test event from the ChekueIT dashboard.' }, id);
  const outcome = await deliver(deliveryId);
  return c.json({ deliveryId, status: outcome.status, responseStatus: outcome.statusCode });
});

/** Manual retry of a failed delivery (resets the schedule). */
data.post('/developer/deliveries/:id/retry', requireUser, requireDeveloper, async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const sql = db();
  const rows = await sql`UPDATE webhook_deliveries SET status = 'pending', next_attempt_at = now(), attempts = 0
                         WHERE id = ${id} AND owner_id = ${me.uid} AND status = 'failed' RETURNING id`;
  if (!rows.length) return c.json({ error: 'Only failed deliveries can be retried.' }, 409);
  const outcome = await deliver(id);
  return c.json({ status: outcome.status, responseStatus: outcome.statusCode });
});

// ─── Shared reports (public read) ───────────────────────────────────────────

/** A shared report never changes, but a document can be revoked or a scam confirmed after it was made. */
async function sharedUpdate(r: Record<string, unknown>): Promise<'issuer_revoked' | 'confirmed_scam' | null> {
  const p = (r.report_payload ?? {}) as Partial<DocumentAnalysisReport & UrlAnalysisReport>;
  if (typeof p.sha256Hash === 'string') {
    const now = await lookupAuthoritativeHash(p.sha256Hash);
    if (now.matched && now.status === 'revoked' && p.authoritativeMatch?.status !== 'revoked') return 'issuer_revoked';
  }
  if (r.verification_status === 'HIGH RISK') return null;
  const hosts = [p, ...(p.qrAnalyses ?? [])].map((x) => x.destinationDomain).filter((h): h is string => typeof h === 'string' && h.includes('.'));
  const known = await communityIntel(hosts.slice(0, 6).flatMap((h) => [h, extractRegistrableDomain(h)]).map((value) => ({ kind: 'domain' as const, value })));
  return known?.status === 'malicious' ? 'confirmed_scam' : null;
}

data.get('/shared/:id', async (c) => {
  const id = c.req.param('id').trim();
  if (!SHARE_ID.test(id)) return c.json({ report: null });
  const sql = db();
  const [r] = await sql`SELECT * FROM shared_reports WHERE id = ${id}`;
  if (!r) return c.json({ report: null });
  return c.json({
    report: {
      id,
      referenceId: r.reference_id,
      ownerUid: 'shared',
      type: r.type,
      // Links shared before 2026-12-25 were stored with their query strings.
      subjectTitle: redactText(String(r.subject_title)),
      riskScore: Number(r.risk_score),
      riskClassification: r.risk_classification,
      verificationStatus: r.verification_status,
      summary: redactText(String(r.summary)),
      reportPayload: redactForSharing(r.report_payload),
      sharedIntegrity: r.integrity === 'server_signed' ? 'server_signed' : 'legacy_unverified',
      sharedUpdate: await sharedUpdate(r),
      createdAtIso: r.original_created_at || iso(r.created_at),
    },
  });
});

// ─── Feedback (guests allowed) ──────────────────────────────────────────────

data.post('/feedback', async (c) => {
  const u = c.get('authUser');
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const category = String(b.category);
  const priority = String(b.severityOrPriority);
  const subject = str(b.subject, 140);
  const message = str(b.message, 2000);
  const page = str(b.pageContext, 60) || 'dashboard';
  const email = str(b.contactEmail, 254) || null;
  if (
    !['feature_request', 'bug_report', 'support_request'].includes(category) ||
    !['low', 'medium', 'high'].includes(priority) ||
    !len(subject, 3, 140) ||
    !len(message, 10, 2000)
  ) {
    return c.json({ error: 'Feedback fields are invalid.' }, 400);
  }
  // Without an address nobody could answer a support request.
  if (category === 'support_request' && !u?.email && !(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return c.json({ error: 'Enter an email address so we can reply.' }, 400);
  }
  const id = makeId('fbk');
  const sql = db();
  await sql`INSERT INTO feedback (id, submitter_id, contact_email, category, severity_or_priority, subject, message, page_context)
    VALUES (${id}, ${u?.uid ?? 'guest'}, ${email}, ${category}, ${priority}, ${subject}, ${message}, ${page})`;
  if (u?.email) {
    await audit(
      { uid: u.uid, email: u.email.toLowerCase(), name: u.name || '', isAdmin: false, adminRole: null, features: [], developerVerified: false, identity: { verified: false, providers: [] } },
      'FEEDBACK_SUBMITTED', 'feedback', id, `[${category}] (${priority}) ${subject}`
    ).catch(() => {});
  }
  return c.json({ id });
});
