/**
 * /api/admin: the Super Admin dashboard API.
 *
 * Every route requires a signed-in, verified, non-suspended user holding an
 * admin role, and checks a specific permission server-side (the UI hiding a
 * button is never the control). Every mutation writes an append-only row to
 * admin_audit_logs, including refused attempts. Nothing here returns sample or
 * placeholder data: every number comes from the database.
 */
import { values } from '../shared/onboarding.ts';
import { CATEGORY_QUESTIONS, summarise } from '../shared/experienceFeedback.ts';
import { toCsv } from '../shared/csv.ts';
import { promptStats } from '../server/feedbackEngagement.ts';
import { FEEDBACK_ID, feedbackOut, listFeedback, resultFeedback, type FeedbackFilter } from '../server/experienceFeedback.ts';
import { APPLICATION_CATEGORIES, isInstitutionCategory } from '../shared/orgApplication.ts';
import { APPLICATION_ID, ApplicationError, applicationOut, decide, DECISIONS as REQUEST_DECISIONS, DOCUMENT_ID, isDecision, tellApplicant } from '../server/orgApplications.ts';
import { linkOrigin } from '../shared/site.ts';
import crypto from 'node:crypto';
import { profileOut } from './issuerRoutes.ts';
import { readEvidence, readPrivateFile } from './evidenceStore.ts';
import { dropLogos, logoResponse } from './logoStore.ts';
import { REPORT_CATEGORY_LABEL } from '../types/community.ts';
import { ACCOUNT_NEWS, tellAccount } from '../server/accountNews.ts';
import { announceConfirmedScam, deleteAnnouncement, listAnnouncements, notifyUser, sendAnnouncement } from '../server/notifications.ts';
import { CORROBORATION_THRESHOLD, redactPII } from '../server/community/indicators.ts';
import { ProfileValidationError, validateDefinition } from '../server/issuer/profile.ts';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { db } from '../server/db.ts';
import { DELETED_LIKE } from '../server/accountData.ts';
import { languageOf } from '../shared/languages.ts';
import { probeProviderHealth } from '../server/providerProbe.ts';
import { ROLE_LABEL } from '../shared/adminRoles.ts';
import { ADMIN_ROLES, hasPermission, complaintScope, isAdminRole, permissionsFor, type Permission } from '../server/rbac.ts';
import { DEFAULT_SETTINGS, SETTING_META, getSettings, invalidateSettingsCache, validateSetting } from '../server/settings.ts';
import { getProviderHealthStatus } from '../server/threatIntel.ts';
import { platformProviderStatus, probePlatformProviders } from './platformProviders.ts';
import { AUDIENCES, PLAN_ID, adminPlanOut, validatePlan, type Audience } from '../server/plans.ts';
import { appUsageFor } from '../server/usage.ts';
import { tellAdmins } from '../server/billing/pricing.ts';
import { allProviders, billingProvider } from '../server/billing/providers.ts';
import type { BillingProvider } from '../server/billing/types.ts';
import { paymentOut, settleByReference, tellRefunded } from '../server/billing/service.ts';
import { invoiceOut } from './billingRoutes.ts';
import { churn, last30Rows, revenueFigures } from '../server/billing/figures.ts';
import { auditEntry, auditedChange, type AuditEntry, type Outcome } from '../server/adminAudit.ts';
import { identityOf } from '../server/developerIdentity.ts';
import { statusAdminRoutes } from './statusAdminRoutes.ts';
import { tellOrganisation, type OrgNews } from '../server/orgNews.ts';
import { complaintAdminRoutes, developerQueueRoutes } from './adminComplaintRoutes.ts';
import { regionalPricingRoutes } from './regionalPricingRoutes.ts';
import { ORG_TYPES, optionalAuth, orgOut, requireUser, type Caller, type DataEnv } from './dataRoutes.ts';
import {
  ADMIN_SESSION_MINUTES,
  LOCKOUT_MINUTES,
  MAX_FAILED_ATTEMPTS,
  hashPassword,
  newSessionToken,
  normaliseIp,
  passwordProblem,
  sha256Hex,
  verifyPassword,
} from '../server/adminAuth.ts';

/** What the admin routes kept in other files need from this one. */
export type AdminTools = { can: typeof can; readBody: typeof readBody; requireReason: typeof requireReason; adminAudit: typeof adminAudit; changeAndAudit: typeof changeAndAudit };

export const admin = new Hono<DataEnv>();

const ID = /^[a-zA-Z0-9_-]{1,128}$/;

function iso(v: unknown): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}
function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function page(c: Context): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 25, 1), 100);
  const offset = Math.max(Number(c.req.query('offset')) || 0, 0);
  return { limit, offset };
}
/** Cloudflare sets CF-Connecting-IP and clients cannot override it; X-Forwarded-For is never trusted. */
function clientIp(c: Context): string | null {
  return normaliseIp(c.req.header('cf-connecting-ip'));
}


async function adminAudit(
  c: Context<DataEnv>,
  action: string,
  targetType: string,
  targetId: string,
  opts: { reason?: string | null; metadata?: Record<string, unknown>; result?: Outcome } = {}
): Promise<void> {
  await auditEntry(entryFor(c, action, targetType, targetId, opts));
}

type AuditOpts = { reason?: string | null; metadata?: Record<string, unknown>; result?: Outcome };
const entryFor = (c: Context<DataEnv>, action: string, targetType: string, targetId: string, opts: AuditOpts): AuditEntry => {
  const me = c.get('caller')!;
  const note = c.get('staffNote');
  return {
    actor: { id: me.uid, email: me.email, role: me.adminRole ?? 'NONE' }, ip: clientIp(c), action, targetType, targetId, ...opts,
    ...(note ? { metadata: { ...opts.metadata, staffNote: note } } : {}),
  };
};

/** Makes a change and writes its audit entry in one statement (see auditedChange). Returns the changed rows. */
async function changeAndAudit(
  c: Context<DataEnv>, change: ReturnType<ReturnType<typeof db>>, action: string, targetType: string, targetId: string,
  opts: AuditOpts & { fromRow?: Record<string, string> } = {}
): Promise<Array<Record<string, any>>> {
  const { fromRow, ...rest } = opts;
  return auditedChange(change, entryFor(c, action, targetType, targetId, rest), fromRow);
}

/** Runs after the answer is sent when it can; local tools have no execution context and wait. */
async function later(c: Context, work: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
}

/** Any admin role; non-admins get 404 so the surface is not advertised. */
const requireAdmin: MiddlewareHandler<DataEnv> = async (c, next) => {
  const me = c.get('caller');
  if (!me?.adminRole) return c.json({ error: 'Not found.' }, 404);
  await next();
};

function can(permission: Permission): MiddlewareHandler<DataEnv> {
  return async (c, next) => {
    const me = c.get('caller')!;
    if (!hasPermission(me.adminRole, permission)) {
      // Refused mutations are evidence too.
      if (c.req.method !== 'GET') {
        await adminAudit(c, 'PERMISSION_DENIED', 'route', c.req.path, { metadata: { permission, method: c.req.method }, result: 'denied' }).catch(() => {});
      }
      return c.json({ error: 'You do not have permission to do this.', permission }, 403);
    }
    await next();
  };
}

/** A note for other staff (`staffNote`) goes into the audit entry of whatever is decided, and nowhere else. */
async function readBody(c: Context): Promise<Record<string, unknown>> {
  const body = ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  c.set('staffNote', str(body.staffNote, 1000));
  return body;
}

/** Sensitive actions must say why (stored in the audit trail). */
function requireReason(body: Record<string, unknown>, min = 5): string | null {
  const r = str(body.reason, 1000);
  return r.length >= min ? r : null;
}

/** The admin panel is only for accounts that signed in with Google. */
const googleGate: MiddlewareHandler<DataEnv> = async (c, next) => {
  const me = c.get('caller')!;
  const sql = db();
  let linked = false;
  try {
    const rows = await sql`SELECT 1 FROM neon_auth.account WHERE "userId"::text = ${me.uid} AND "providerId" = 'google' LIMIT 1`;
    linked = rows.length > 0;
  } catch (err) {
    console.error('[admin] google link check failed:', err);
  }
  if (!linked) {
    await adminAudit(c, 'ADMIN_PROVIDER_REFUSED', 'route', c.req.path, { result: 'denied' }).catch(() => {});
    return c.json({ error: 'Administration requires the Google account that holds this role.', code: 'google_required' }, 403);
  }
  await next();
};

// optionalAuth verifies the Neon Auth bearer token; requireUser then insists on it.
admin.use('*', optionalAuth, requireUser, requireAdmin, googleGate);

// ─── Step-up unlock (admin email + password) ────────────────────────────────

async function activeSession(c: Context<DataEnv>): Promise<{ expiresAtIso: string | null } | null> {
  const token = c.req.header('x-admin-session');
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const me = c.get('caller')!;
  const sql = db();
  const [row] = await sql`
    SELECT expires_at FROM admin_sessions
    WHERE token_hash = ${await sha256Hex(token)} AND user_id = ${me.uid} AND revoked_at IS NULL AND expires_at > now()`;
  if (!row) return null;
  return { expiresAtIso: iso(row.expires_at) };
}

admin.get('/session', async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const [cred] = await sql`SELECT locked_until FROM admin_credentials WHERE user_id = ${me.uid}`;
  const session = await activeSession(c);
  return c.json({
    unlocked: !!session,
    expiresAtIso: session?.expiresAtIso ?? null,
    credentialsConfigured: !!cred,
    canCreateCredentials: !cred && me.adminRole !== 'SUPER_ADMIN',
    lockedUntilIso: cred?.locked_until && new Date(String(cred.locked_until)) > new Date() ? iso(cred.locked_until) : null,
  });
});

/** Opens an unlocked admin session and returns its token (shown to the browser once). */
async function openSession(c: Context<DataEnv>, action: 'ADMIN_UNLOCK' | 'ADMIN_CREDENTIALS_CREATE'): Promise<{ token: string; expiresAtIso: string }> {
  const me = c.get('caller')!;
  const sql = db();
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_MINUTES * 60_000);
  await sql`
    INSERT INTO admin_sessions (token_hash, user_id, ip, expires_at)
    VALUES (${await sha256Hex(token)}, ${me.uid}, ${clientIp(c)}, ${expiresAt.toISOString()})`;
  await sql`DELETE FROM admin_sessions WHERE user_id = ${me.uid} AND (expires_at < now() - interval '7 days')`;
  await adminAudit(c, action, 'admin_session', me.uid, { metadata: { expiresAt: expiresAt.toISOString() } });
  return { token, expiresAtIso: expiresAt.toISOString() };
}

/**
 * First visit after being given a role: the admin chooses their own sign-in and
 * is signed in at once. Only while none exists, and never for a Super admin,
 * whose sign-in is set by the platform owner (npm run admin:credentials).
 */
admin.post('/session/setup', async (c) => {
  const me = c.get('caller')!;
  const body = await readBody(c);
  const email = str(body.email, 254).toLowerCase();
  if (me.adminRole === 'SUPER_ADMIN') {
    await adminAudit(c, 'ADMIN_CREDENTIALS_CREATE', 'admin_credentials', me.uid, { result: 'denied', metadata: { why: 'super_admin' } });
    return c.json({ error: 'A Super admin sign-in can only be set by the platform owner.' }, 403);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: 'Enter a valid email.', field: 'email' }, 400);
  const problem = passwordProblem(body.password);
  if (problem) return c.json({ error: problem, field: 'password' }, 400);
  const sql = db();
  const hash = await hashPassword(String(body.password));
  // The role is checked again here, in case it changed while the password was being hashed.
  const created = await sql`
    INSERT INTO admin_credentials (user_id, login_email, password_hash, updated_by)
    SELECT ar.user_id, ${email}, ${hash}, ar.user_id FROM admin_roles ar WHERE ar.user_id = ${me.uid} AND ar.role <> 'SUPER_ADMIN'
    ON CONFLICT (user_id) DO NOTHING RETURNING user_id`;
  if (!created.length) return c.json({ error: 'Your admin sign-in already exists. Sign in with it instead.', code: 'credentials_exist' }, 409);
  return c.json(await openSession(c, 'ADMIN_CREDENTIALS_CREATE'), 201);
});

admin.post('/session', async (c) => {
  const me = c.get('caller')!;
  const body = await readBody(c);
  const email = str(body.email, 254).toLowerCase();
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  const sql = db();
  const [exists] = await sql`SELECT locked_until FROM admin_credentials WHERE user_id = ${me.uid}`;
  if (!exists) return c.json({ error: 'Admin sign-in is not set up for this account.', code: 'no_credentials' }, 403);
  // Every guess is counted before the password is checked, so guesses sent at the
  // same moment cannot share one count. A correct password clears it below.
  const [cred] = await sql`
    UPDATE admin_credentials SET
      locked_until = CASE WHEN failed_attempts + 1 >= ${MAX_FAILED_ATTEMPTS} THEN now() + make_interval(mins => ${LOCKOUT_MINUTES}) END,
      failed_attempts = CASE WHEN failed_attempts + 1 >= ${MAX_FAILED_ATTEMPTS} THEN 0 ELSE failed_attempts + 1 END
    WHERE user_id = ${me.uid} AND (locked_until IS NULL OR locked_until <= now())
    RETURNING login_email, password_hash, failed_attempts, locked_until`;
  if (!cred) {
    const until = exists.locked_until ? new Date(String(exists.locked_until)) : new Date(Date.now() + LOCKOUT_MINUTES * 60_000);
    return c.json({ error: `Too many failed attempts. Try again after ${until.toLocaleTimeString()}.`, code: 'locked' }, 429);
  }
  const ok = email === cred.login_email && (await verifyPassword(password, String(cred.password_hash)));
  if (!ok) {
    const lock = !!cred.locked_until;
    const attempts = lock ? MAX_FAILED_ATTEMPTS : Number(cred.failed_attempts);
    await adminAudit(c, 'ADMIN_UNLOCK', 'admin_session', me.uid, { result: 'failed', metadata: { attempts, locked: lock } });
    return c.json(
      { error: lock ? `Too many failed attempts. Admin sign-in is locked for ${LOCKOUT_MINUTES} minutes.` : 'Admin email or password is incorrect.' },
      lock ? 429 : 401
    );
  }
  await sql`UPDATE admin_credentials SET failed_attempts = 0, locked_until = NULL WHERE user_id = ${me.uid}`;
  return c.json(await openSession(c, 'ADMIN_UNLOCK'));
});

admin.delete('/session', async (c) => {
  const token = c.req.header('x-admin-session');
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    const sql = db();
    await sql`UPDATE admin_sessions SET revoked_at = now() WHERE token_hash = ${await sha256Hex(token)} AND revoked_at IS NULL`;
  }
  return c.json({ ok: true });
});

/** Everything below requires an unlocked admin session. */
admin.use('*', async (c, next) => {
  if (!(await activeSession(c))) {
    return c.json({ error: 'Unlock the admin panel to continue.', code: 'admin_session_required' }, 401);
  }
  await next();
});

// ─── Security: own admin credentials (every admin) ──────────────────────────

admin.get('/security', async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const [[cred], [sessions]] = await Promise.all([
    sql`SELECT login_email, updated_at FROM admin_credentials WHERE user_id = ${me.uid}`,
    sql`SELECT count(*)::int AS n FROM admin_sessions WHERE user_id = ${me.uid} AND revoked_at IS NULL AND expires_at > now()`,
  ]);
  return c.json({
    loginEmail: cred?.login_email ?? null,
    passwordUpdatedAtIso: iso(cred?.updated_at),
    activeSessions: sessions.n,
  });
});

admin.put('/security/credentials', async (c) => {
  const me = c.get('caller')!;
  const body = await readBody(c);
  const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const next = body.newPassword;
  const newEmail = body.newEmail === undefined || body.newEmail === '' ? null : str(body.newEmail, 254).toLowerCase();
  const sql = db();
  const [cred] = await sql`SELECT login_email, password_hash FROM admin_credentials WHERE user_id = ${me.uid}`;
  if (!cred) return c.json({ error: 'Admin sign-in is not set up for this account.' }, 404);
  if (!(await verifyPassword(current, String(cred.password_hash)))) {
    await adminAudit(c, 'ADMIN_CREDENTIALS_CHANGE', 'admin_credentials', me.uid, { result: 'failed', metadata: { why: 'wrong_current_password' } });
    return c.json({ error: 'Current password is incorrect.' }, 401);
  }
  if (newEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return c.json({ error: 'Enter a valid admin email.' }, 400);
  let hash = String(cred.password_hash);
  if (next !== undefined && next !== '') {
    const problem = passwordProblem(next);
    if (problem) return c.json({ error: problem }, 400);
    if (await verifyPassword(String(next), hash)) return c.json({ error: 'Choose a password different from the current one.' }, 400);
    hash = await hashPassword(String(next));
  } else if (!newEmail) {
    return c.json({ error: 'Nothing to change.' }, 400);
  }
  await sql`
    UPDATE admin_credentials SET password_hash = ${hash}, login_email = ${newEmail ?? cred.login_email}, updated_at = now(), updated_by = ${me.uid}
    WHERE user_id = ${me.uid}`;
  // Every other unlocked session ends; this one stays.
  const token = c.req.header('x-admin-session') ?? '';
  await sql`UPDATE admin_sessions SET revoked_at = now() WHERE user_id = ${me.uid} AND revoked_at IS NULL AND token_hash <> ${await sha256Hex(token)}`;
  await adminAudit(c, 'ADMIN_CREDENTIALS_CHANGE', 'admin_credentials', me.uid, {
    metadata: { passwordChanged: hash !== cred.password_hash, emailChanged: !!newEmail && newEmail !== cred.login_email },
  });
  return c.json({ ok: true });
});

// ─── Session / capabilities ─────────────────────────────────────────────────

admin.get('/me', (c) => {
  const me = c.get('caller')!;
  return c.json({ uid: me.uid, email: me.email, role: me.adminRole, permissions: permissionsFor(me.adminRole) });
});

// ─── Overview ───────────────────────────────────────────────────────────────

admin.get('/overview', can('analytics.read'), async (c) => {
  const sql = db();
  const [users, orgsByStatus, orgsByType, verifByType, verifByStatus, trend, keys, feedback, admins, pendingOrgs, [growth]] = await Promise.all([
    sql`SELECT count(*)::int AS total,
               count(*) FILTER (WHERE status = 'suspended')::int AS suspended,
               count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new_7d,
               count(*) FILTER (WHERE last_seen_at > now() - interval '30 days')::int AS active_30d
        FROM app_users WHERE email NOT LIKE ${DELETED_LIKE}`,
    sql`SELECT verification_status AS key, count(*)::int AS n FROM organizations GROUP BY 1`,
    sql`SELECT org_type AS key, count(*)::int AS n FROM organizations GROUP BY 1`,
    sql`SELECT type AS key, count(*)::int AS n FROM verifications GROUP BY 1`,
    sql`SELECT verification_status AS key, count(*)::int AS n FROM verifications GROUP BY 1`,
    sql`SELECT to_char(d, 'YYYY-MM-DD') AS day,
               (SELECT count(*)::int FROM verifications v WHERE v.created_at >= d AND v.created_at < d + interval '1 day') AS verifications,
               (SELECT count(*)::int FROM app_users u WHERE u.created_at >= d AND u.created_at < d + interval '1 day') AS signups
        FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') AS d
        ORDER BY d`,
    sql`SELECT count(*) FILTER (WHERE status = 'active')::int AS active, COALESCE(sum(usage_count), 0)::int AS usage FROM api_keys`,
    sql`SELECT count(*) FILTER (WHERE status = 'new')::int AS new, count(*)::int AS total FROM feedback`,
    sql`SELECT role AS key, count(*)::int AS n FROM admin_roles GROUP BY 1`,
    sql`SELECT count(*)::int AS n FROM organizations WHERE verification_status IN ('pending', 'info_requested')`,
    sql`SELECT
      (SELECT count(*)::int FROM organizations o WHERE EXISTS (SELECT 1 FROM verifications v WHERE v.org_id = o.id AND v.created_at > now() - interval '30 days')
        OR EXISTS (SELECT 1 FROM audit_logs a WHERE a.org_id = o.id AND a.created_at > now() - interval '30 days' AND a.actor_id <> 'chekueit')
        OR EXISTS (SELECT 1 FROM api_requests r WHERE r.org_id = o.id AND r.created_at > now() - interval '30 days')) AS active_orgs_30d,
      (SELECT count(*)::int FROM organizations WHERE created_at > now() - interval '30 days') AS new_orgs_30d,
      (SELECT count(*)::int FROM app_users WHERE account_type = 'developer' AND email NOT LIKE ${DELETED_LIKE}) AS developers,
      (SELECT count(*)::int FROM app_users WHERE account_type = 'developer' AND email NOT LIKE ${DELETED_LIKE} AND created_at > now() - interval '30 days') AS new_developers_30d,
      (SELECT count(DISTINCT owner_id)::int FROM api_keys WHERE status = 'active') AS accounts_with_key,
      (SELECT count(DISTINCT owner_id)::int FROM api_requests WHERE environment = 'live' AND status_code < 400 AND created_at > now() - interval '30 days') AS accounts_calling_30d`,
  ]);
  const toMap = (rows: Record<string, unknown>[]) => Object.fromEntries(rows.map((r) => [String(r.key), Number(r.n)]));
  const highRisk = await sql`SELECT count(*)::int AS n FROM verifications WHERE verification_status = 'HIGH RISK' OR risk_score >= 70`;
  return c.json({
    users: users[0],
    organisations: { byStatus: toMap(orgsByStatus), byType: toMap(orgsByType), awaitingReview: pendingOrgs[0].n },
    verifications: { byType: toMap(verifByType), byStatus: toMap(verifByStatus), highRisk: highRisk[0].n },
    trend,
    apiKeys: keys[0],
    growth,
    feedback: feedback[0],
    admins: toMap(admins),
    providers: getProviderHealthStatus().map((p) => ({ id: p.id, name: p.name, configured: p.configured })),
    generatedAt: new Date().toISOString(),
  });
});

// ─── Countries ─────────────────────────────────────────────────────────

/** Where people are and what they use, by country. Money is never added up across currencies. */
admin.get('/regions', can('analytics.read'), async (c) => {
  const sql = db();
  const money = permissionsFor(c.get('caller')!.adminRole).includes('billing.read');
  const [people, checks, scams, languages, payments, renewals] = await Promise.all([
    sql`SELECT country, count(*)::int AS users, count(*) FILTER (WHERE last_seen_at > now() - interval '30 days')::int AS active
        FROM app_users WHERE email NOT LIKE ${DELETED_LIKE} GROUP BY 1`,
    sql`SELECT u.country, count(*)::int AS checks, count(*) FILTER (WHERE v.risk_score >= 60)::int AS high_risk
        FROM verifications v JOIN app_users u ON u.id = v.owner_id WHERE v.created_at > now() - interval '30 days' GROUP BY 1`,
    sql`SELECT country, sum(n)::int AS reports, (array_agg(category ORDER BY n DESC, category))[1] AS top_category
        FROM (SELECT u.country, r.category, count(*) AS n FROM community_reports r JOIN app_users u ON u.id = r.reporter_id
              WHERE r.created_at > now() - interval '30 days' AND r.status <> 'rejected' GROUP BY 1, 2) x GROUP BY 1`,
    sql`SELECT preferred_language AS code, count(*)::int AS users FROM app_users WHERE email NOT LIKE ${DELETED_LIKE} GROUP BY 1 ORDER BY 2 DESC, 1`,
    money
      ? sql`SELECT currency, provider,
                   count(*) FILTER (WHERE status IN ('success', 'refunded', 'partially_refunded'))::int AS paid,
                   count(*) FILTER (WHERE status = 'failed')::int AS failed,
                   COALESCE(sum(total_kobo - refunded_kobo) FILTER (WHERE status IN ('success', 'refunded', 'partially_refunded')), 0)::bigint AS net_minor
            FROM payments WHERE created_at > now() - interval '30 days' GROUP BY 1, 2 ORDER BY 1, 2`
      : [],
    money
      ? sql`SELECT count(*)::int AS n FROM subscriptions WHERE status = 'active' AND NOT cancel_at_period_end AND current_period_end BETWEEN now() AND now() + interval '30 days'`
      : [],
  ]);
  type Row = { country: string | null; users: number; active: number; checks: number; highRisk: number; reports: number; topCategory: string | null };
  const byCountry = new Map<string | null, Row>();
  const at = (r: Record<string, unknown>) => {
    const country = (r.country as string | null) ?? null;
    if (!byCountry.has(country)) byCountry.set(country, { country, users: 0, active: 0, checks: 0, highRisk: 0, reports: 0, topCategory: null });
    return byCountry.get(country)!;
  };
  for (const r of people) Object.assign(at(r), { users: r.users, active: r.active });
  for (const r of checks) Object.assign(at(r), { checks: r.checks, highRisk: r.high_risk });
  for (const r of scams) Object.assign(at(r), { reports: r.reports, topCategory: r.top_category });
  return c.json({
    countries: [...byCountry.values()].sort((a, b) => b.users - a.users || b.checks - a.checks),
    languages: languages.map((l) => ({ code: l.code, name: languageOf(l.code).english, users: l.users })),
    money: money
      ? { renewals: Number(renewals[0]?.n ?? 0), payments: payments.map((p) => ({ currency: p.currency, provider: p.provider, paid: p.paid, failed: p.failed, netMinor: Number(p.net_minor) })) }
      : null,
  });
});

// ─── Users ──────────────────────────────────────────────────────────────────

function userOut(r: Record<string, unknown>) {
  return {
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    accountType: (r.account_type as string | null) ?? null,
    developerEnabled: r.developer_enabled === true,
    onboardingCompletedAtIso: r.onboarding_completed_at ? iso(r.onboarding_completed_at) : null,
    firstName: (r.first_name as string | null) ?? null,
    lastName: (r.last_name as string | null) ?? null,
    country: (r.country as string | null) ?? null,
    region: (r.region as string | null) ?? null,
    phone: (r.phone as string | null) ?? null,
    phoneSource: (r.phone_source as string | null) ?? null,
    status: r.status,
    suspendedReason: r.suspended_reason ?? null,
    adminRole: r.admin_role ?? null,
    orgId: r.org_id ?? null,
    createdAtIso: iso(r.created_at),
    lastSeenAtIso: iso(r.last_seen_at),
    verificationCount: r.verification_count !== undefined ? Number(r.verification_count) : undefined,
  };
}

admin.get('/users', can('users.read'), async (c) => {
  const { limit, offset } = page(c);
  const q = str(c.req.query('q'), 120).toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const status = c.req.query('status');
  const st = status === 'active' || status === 'suspended' ? status : null;
  const accountType = c.req.query('accountType');
  const at = ['personal', 'developer', 'business', 'institution'].includes(accountType ?? '') ? accountType! : null;
  const onboarding = c.req.query('onboarding');
  const ob = onboarding === 'complete' || onboarding === 'incomplete' ? onboarding : null;
  const sql = db();
  const rows = await sql`
    SELECT u.*, ar.role AS admin_role,
           (SELECT count(*) FROM verifications v WHERE v.owner_id = u.id) AS verification_count,
           count(*) OVER() AS total
    FROM app_users u LEFT JOIN admin_roles ar ON ar.user_id = u.id
    WHERE u.email NOT LIKE ${DELETED_LIKE} AND (${like}::text IS NULL OR lower(u.email) LIKE ${like} OR lower(u.display_name) LIKE ${like})
      AND (${st}::text IS NULL OR u.status = ${st})
      AND (${at}::text IS NULL OR u.account_type = ${at})
      AND (${ob}::text IS NULL OR (${ob} = 'complete') = (u.onboarding_completed_at IS NOT NULL))
    ORDER BY u.created_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return c.json({ users: rows.map(userOut), total: rows.length ? Number(rows[0].total) : 0, limit, offset });
});

admin.get('/users/:id', can('users.read'), async (c) => {
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  const sql = db();
  const [u] = await sql`
    SELECT u.*, ar.role AS admin_role, (SELECT count(*) FROM verifications v WHERE v.owner_id = u.id) AS verification_count
    FROM app_users u LEFT JOIN admin_roles ar ON ar.user_id = u.id WHERE u.id = ${id}`;
  if (!u) return c.json({ error: 'User not found.' }, 404);
  const may = permissionsFor(c.get('caller')!.adminRole);
  const scope = complaintScope(c.get('caller')!.adminRole);
  const [billing, logs, tickets] = [may.includes('billing.read'), may.includes('audit_logs.read'), may.includes('complaints.read')];
  const [orgs, recent, keys, devProfile, emails, usage, subs, payments, complaints, staffActions, activity] = await Promise.all([
    sql`SELECT o.id, o.name, o.verification_status, m.member_role FROM organization_members m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = ${id}`,
    sql`SELECT id, reference_id, type, verification_status, risk_score, created_at FROM verifications WHERE owner_id = ${id} ORDER BY created_at DESC LIMIT 10`,
    sql`SELECT count(*) FILTER (WHERE status = 'active')::int AS active, (SELECT access FROM api_accounts WHERE user_id = ${id}) AS access FROM api_keys WHERE owner_id = ${id}`,
    sql`SELECT developer_type, primary_role, primary_technology, intents, project_name, website_url, repository_url, expected_usage FROM developer_profiles WHERE user_id = ${id}`,
    sql`SELECT kind, subject, status, error, attempts, updated_at FROM email_log WHERE user_id = ${id} ORDER BY created_at DESC LIMIT 10`,
    appUsageFor(id),
    billing ? sql`SELECT s.id, s.status, s.billing_interval, s.current_period_end, s.cancel_at_period_end, s.suspended_reason, s.provider, p.name, p.audience FROM subscriptions s JOIN api_plans p ON p.id = s.plan_id WHERE s.user_id = ${id}` : [],
    billing ? sql`SELECT id, reference, provider, status, total_kobo, refunded_kobo, currency, created_at FROM payments WHERE user_id = ${id} ORDER BY created_at DESC LIMIT 5` : [],
    tickets ? sql`SELECT id, reference, subject, category, status, created_at FROM complaints WHERE user_id = ${id} AND (${scope}::text[] IS NULL OR category = ANY(${scope}::text[])) ORDER BY created_at DESC LIMIT 10` : [],
    logs ? sql`SELECT id, action, actor_email, reason, metadata->>'staffNote' AS note, result, created_at FROM admin_audit_logs WHERE target_type = 'user' AND target_id = ${id} ORDER BY created_at DESC LIMIT 10` : [],
    logs ? sql`SELECT id, action, details, created_at FROM audit_logs WHERE actor_id = ${id} ORDER BY created_at DESC LIMIT 10` : [],
  ]);
  const identity = await identityOf(id);
  // Session data lives in Neon Auth; tolerate its absence (e.g. schema change).
  let sessions: { active: number; lastLoginIso: string | null } | null = null;
  try {
    const [s] = await sql`SELECT count(*) FILTER (WHERE "expiresAt" > now())::int AS active, max("createdAt") AS last_login FROM neon_auth.session WHERE "userId"::text = ${id}`;
    sessions = { active: Number(s.active), lastLoginIso: iso(s.last_login) };
  } catch {
    sessions = null;
  }
  return c.json({
    user: userOut(u),
    organisations: orgs.map((o) => ({ id: o.id, name: o.name, verificationStatus: o.verification_status, memberRole: o.member_role })),
    recentVerifications: recent.map((v) => ({
      id: v.id,
      referenceId: v.reference_id,
      type: v.type,
      verificationStatus: v.verification_status,
      riskScore: Number(v.risk_score),
      createdAtIso: iso(v.created_at),
    })),
    activeApiKeys: keys[0].active,
    apiSuspended: keys[0].access === 'suspended',
    /** Null when this role may not see it. */
    legalHoldAtIso: may.includes('users.hold') ? iso(u.legal_hold_at) : null,
    usage,
    emails: emails.map((e) => ({ kind: e.kind, subject: e.subject, status: e.status, error: e.error ?? null, attempts: Number(e.attempts), updatedAtIso: iso(e.updated_at) })),
    developerIdentity: { status: identity.status, accounts: identity.connections.map((x) => ({ provider: x.provider, username: x.username, profileUrl: x.profileUrl, verifiedAtIso: x.verifiedAtIso })) },
    developerProfile: devProfile[0]
      ? {
          developerType: devProfile[0].developer_type,
          primaryRole: devProfile[0].primary_role,
          primaryTechnology: devProfile[0].primary_technology,
          intents: devProfile[0].intents,
          projectName: devProfile[0].project_name,
          websiteUrl: devProfile[0].website_url,
          repositoryUrl: devProfile[0].repository_url,
          expectedUsage: devProfile[0].expected_usage,
        }
      : null,
    sessions,
    // null: this administrator's role may not see that part.
    subscription: !billing ? null : subs.map((s) => ({
      id: s.id, planName: s.name, audience: s.audience, status: s.status, interval: s.billing_interval, provider: s.provider,
      currentPeriodEndIso: iso(s.current_period_end), cancelAtPeriodEnd: s.cancel_at_period_end, suspendedReason: s.suspended_reason ?? null,
    })),
    payments: !billing ? null : payments.map((p) => ({ id: p.id, reference: p.reference, provider: p.provider, status: p.status, totalKobo: Number(p.total_kobo), refundedKobo: Number(p.refunded_kobo), currency: p.currency, createdAtIso: iso(p.created_at) })),
    complaints: !tickets ? null : complaints.map((x) => ({ id: x.id, reference: x.reference, subject: x.subject, category: x.category, status: x.status, createdAtIso: iso(x.created_at) })),
    staffActions: !logs ? null : staffActions.map((a) => ({ id: a.id, action: a.action, actorEmail: a.actor_email, reason: a.reason ?? null, staffNote: a.note ?? null, result: a.result, createdAtIso: iso(a.created_at) })),
    activity: !logs ? null : activity.map((a) => ({ id: a.id, action: a.action, details: a.details, createdAtIso: iso(a.created_at) })),
  });
});

async function revokeSessions(userId: string): Promise<number | null> {
  try {
    const sql = db();
    const rows = await sql`DELETE FROM neon_auth.session WHERE "userId"::text = ${userId} RETURNING 1`;
    // Browser Guard keeps its own sign-in, so it has to be disconnected too.
    await sql`UPDATE extension_devices SET revoked_at = now() WHERE user_id = ${userId} AND revoked_at IS NULL`;
    return rows.length;
  } catch (err) {
    console.error('[admin] session revoke failed:', err);
    return null;
  }
}

/** Only a Super admin may act on another administrator's account. Returns the refusal, or null. */
async function refuseAdminTarget(c: Context<DataEnv>, action: string, id: string, reason: string): Promise<Response | null> {
  if (c.get('caller')!.adminRole === 'SUPER_ADMIN') return null;
  const [target] = await db()`SELECT role FROM admin_roles WHERE user_id = ${id}`;
  if (!target) return null;
  await adminAudit(c, action, 'user', id, { reason, result: 'denied', metadata: { why: 'target_admin' } });
  return c.json({ error: 'Only a Super admin can do this to another administrator.' }, 403);
}

admin.post('/users/:id/suspend', can('users.suspend'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  if (id === me.uid) {
    await adminAudit(c, 'USER_SUSPEND', 'user', id, { reason, result: 'denied', metadata: { why: 'self' } });
    return c.json({ error: 'You cannot suspend your own account.' }, 400);
  }
  const sql = db();
  const [target] = await sql`SELECT u.id, u.email, u.status, ar.role FROM app_users u LEFT JOIN admin_roles ar ON ar.user_id = u.id WHERE u.id = ${id}`;
  if (!target) return c.json({ error: 'User not found.' }, 404);
  if (target.role === 'SUPER_ADMIN') {
    await adminAudit(c, 'USER_SUSPEND', 'user', id, { reason, result: 'denied', metadata: { why: 'target_super_admin' } });
    return c.json({ error: 'A Super admin cannot be suspended. Remove the role first.' }, 403);
  }
  if (target.role && me.adminRole !== 'SUPER_ADMIN') {
    await adminAudit(c, 'USER_SUSPEND', 'user', id, { reason, result: 'denied', metadata: { why: 'target_admin' } });
    return c.json({ error: 'Only a Super admin can suspend another administrator.' }, 403);
  }
  await changeAndAudit(c, sql`UPDATE app_users SET status = 'suspended', suspended_reason = ${reason}, updated_at = now() WHERE id = ${id} RETURNING id`,
    'USER_SUSPEND', 'user', id, { reason, metadata: { email: target.email, previousStatus: target.status } });
  const revoked = await revokeSessions(id);
  if (revoked) await adminAudit(c, 'USER_SESSIONS_REVOKE', 'user', id, { reason, metadata: { sessionsRevoked: revoked } });
  if (target.status !== 'suspended') await later(c, tellAccount(id, 'suspended', ACCOUNT_NEWS.suspended(reason), linkOrigin(c.req.url)));
  return c.json({ ok: true, sessionsRevoked: revoked });
});

// Grant or revoke developer tools for an account (API keys stop working when off).
admin.post('/users/:id/developer', can('users.update'), async (c) => {
  const id = c.req.param('id');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  if (typeof body.enabled !== 'boolean') return c.json({ error: 'enabled must be true or false.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const me = c.get('caller')!;
  const sql = db();
  const [row] = await changeAndAudit(c, sql`
    UPDATE app_users SET developer_enabled = ${body.enabled},
      developer_enabled_at = CASE WHEN ${body.enabled} THEN now() ELSE developer_enabled_at END,
      developer_enabled_by = CASE WHEN ${body.enabled} THEN ${me.uid} ELSE developer_enabled_by END,
      updated_at = now()
    WHERE id = ${id} RETURNING email`, body.enabled ? 'USER_DEVELOPER_ENABLED' : 'USER_DEVELOPER_DISABLED', 'user', id, { reason, fromRow: { email: 'email' } });
  if (!row) return c.json({ error: 'User not found.' }, 404);
  return c.json({ ok: true });
});

/**
 * Stops or restores the developer API for one account and leaves the rest of
 * it alone. Unlike developer tools, the user cannot switch this back on.
 */
admin.post('/users/:id/api-access', can('users.suspend'), async (c) => {
  const id = c.req.param('id');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  if (typeof body.suspended !== 'boolean') return c.json({ error: 'suspended must be true or false.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const action = body.suspended ? 'USER_API_SUSPEND' : 'USER_API_RESTORE';
  const refused = await refuseAdminTarget(c, action, id, reason);
  if (refused) return refused;
  const sql = db();
  const [user] = await sql`SELECT email FROM app_users WHERE id = ${id}`;
  if (!user) return c.json({ error: 'User not found.' }, 404);
  const access = body.suspended ? 'suspended' : 'enabled';
  // A new row needs a plan. A default plan here is ignored by effective_plan_id(), so nobody's plan changes.
  const rows = await changeAndAudit(c, sql`
    INSERT INTO api_accounts AS a (user_id, plan_id, access, suspended_reason)
    SELECT ${id}, p.id, ${access}, ${body.suspended ? reason.slice(0, 500) : null} FROM api_plans p WHERE p.is_default AND p.audience = 'personal' LIMIT 1
    ON CONFLICT (user_id) DO UPDATE SET access = EXCLUDED.access, suspended_reason = EXCLUDED.suspended_reason, updated_at = now()
      WHERE a.access <> EXCLUDED.access
    RETURNING user_id`, action, 'user', id, { reason, metadata: { email: user.email } });
  if (!rows.length) return c.json({ error: body.suspended ? 'API access is already suspended.' : 'API access is not suspended.' }, 409);
  await notifyUser(id, body.suspended
    ? { kind: 'support', title: 'Your API access was suspended', body: `Your API keys are refused until ChekueIT restores access. Reason: ${reason}`, page: 'support' }
    : { kind: 'support', title: 'Your API access was restored', body: 'Your API keys work again.', page: 'integrations' });
  return c.json({ ok: true });
});

/** The person has to sign in to GitHub or GitLab again before their API keys work. */
admin.post('/users/:id/developer-identity', can('users.suspend'), async (c) => {
  const id = c.req.param('id');
  const reason = requireReason(await readBody(c));
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const refused = await refuseAdminTarget(c, 'USER_IDENTITY_RECHECK', id, reason);
  if (refused) return refused;
  const rows = await changeAndAudit(c, db()`
    UPDATE developer_verifications SET status = 'requires_reverification', updated_at = now() WHERE user_id = ${id} AND status = 'verified' RETURNING user_id`,
    'USER_IDENTITY_RECHECK', 'user', id, { reason });
  if (!rows.length) return c.json({ error: 'This account has no verified developer identity.' }, 409);
  await db()`INSERT INTO developer_verification_events (user_id, event_type) VALUES (${id}, 'reverification_required')`;
  await notifyUser(id, { kind: 'support', title: 'Verify your developer identity again', body: 'Your API keys are refused until you connect GitHub or GitLab again.', page: 'integrations' });
  return c.json({ ok: true });
});

/** Keeps one account's API request log for a legal matter, past 13 months and past the deletion of the account. The customer is not told. */
admin.post('/users/:id/legal-hold', can('users.hold'), async (c) => {
  const id = c.req.param('id');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  if (typeof body.hold !== 'boolean') return c.json({ error: 'hold must be true or false.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const rows = await changeAndAudit(c, sql`
    UPDATE app_users SET legal_hold_at = CASE WHEN ${body.hold}::boolean THEN now() END WHERE id = ${id} AND (legal_hold_at IS NULL) = ${body.hold}::boolean RETURNING id`,
    body.hold ? 'USER_LEGAL_HOLD' : 'USER_LEGAL_HOLD_END', 'user', id, { reason });
  if (!rows.length) return c.json({ error: body.hold ? 'This log is already being kept, or the user does not exist.' : 'This log is not being kept.' }, 409);
  // The account was deleted in the meantime: its log should have gone with it.
  if (!body.hold) await sql`DELETE FROM api_requests WHERE owner_id = ${id} AND EXISTS (SELECT 1 FROM app_users WHERE id = ${id} AND legal_hold_at IS NULL AND email LIKE ${DELETED_LIKE})`;
  return c.json({ ok: true });
});

admin.post('/users/:id/reactivate', can('users.suspend'), async (c) => {
  const id = c.req.param('id');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const refused = await refuseAdminTarget(c, 'USER_REACTIVATE', id, reason);
  if (refused) return refused;
  const sql = db();
  const [before] = await sql`SELECT status FROM app_users WHERE id = ${id}`;
  const rows = await changeAndAudit(c, sql`UPDATE app_users SET status = 'active', suspended_reason = NULL, updated_at = now() WHERE id = ${id} AND email NOT LIKE ${DELETED_LIKE} RETURNING email`,
    'USER_REACTIVATE', 'user', id, { reason, fromRow: { email: 'email' } });
  if (!rows.length) return c.json({ error: 'User not found.' }, 404);
  if (before?.status === 'suspended') await later(c, tellAccount(id, 'restored', ACCOUNT_NEWS.restored(), linkOrigin(c.req.url)));
  return c.json({ ok: true });
});

admin.post('/users/:id/sessions/revoke', can('users.suspend'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  if (id === me.uid) return c.json({ error: 'Sign out from your own account menu instead.' }, 400);
  const refused = await refuseAdminTarget(c, 'USER_SESSIONS_REVOKE', id, reason);
  if (refused) return refused;
  const revoked = await revokeSessions(id);
  if (revoked === null) {
    await adminAudit(c, 'USER_SESSIONS_REVOKE', 'user', id, { reason, result: 'failed' });
    return c.json({ error: 'Sessions could not be revoked.' }, 502);
  }
  await adminAudit(c, 'USER_SESSIONS_REVOKE', 'user', id, { reason, metadata: { sessionsRevoked: revoked } });
  return c.json({ ok: true, sessionsRevoked: revoked });
});

// ─── Organisations & institutions ───────────────────────────────────────────

const ORG_STATUSES = ['pending', 'under_review', 'info_requested', 'verified', 'rejected', 'suspended', 'revoked'] as const;

admin.get('/organizations', can('organisations.read'), async (c) => {
  const { limit, offset } = page(c);
  const status = c.req.query('status');
  const st = (ORG_STATUSES as readonly string[]).includes(status ?? '') ? status! : null;
  const type = c.req.query('type');
  const ty = (ORG_TYPES as readonly string[]).includes(type ?? '') ? type! : null;
  const category = c.req.query('category');
  const cat = category === 'business' || category === 'institution' ? category : null;
  const q = str(c.req.query('q'), 120).toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const sql = db();
  const rows = await sql`
    SELECT o.*, u.email AS owner_email,
           (SELECT count(*) FROM organization_members m WHERE m.org_id = o.id) AS member_count,
           (SELECT count(*) FROM authoritative_records r WHERE r.org_id = o.id) AS record_count,
           count(*) OVER() AS total
    FROM organizations o LEFT JOIN app_users u ON u.id = o.owner_id
    WHERE (${st}::text IS NULL OR o.verification_status = ${st})
      AND (${c.req.query('reinstatement') !== '1'} OR o.reinstatement_requested_at IS NOT NULL)
      AND (${c.req.query('logo') !== '1'} OR (o.logo_waiting_id IS NOT NULL AND o.verification_status = 'verified'))
      AND (${ty}::text IS NULL OR o.org_type = ${ty})
      AND (${cat}::text IS NULL OR o.account_category = ${cat})
      AND (${like}::text IS NULL OR lower(o.name) LIKE ${like} OR lower(o.official_domain) LIKE ${like})
    ORDER BY (o.verification_status IN ('pending', 'under_review', 'info_requested') OR o.reinstatement_requested_at IS NOT NULL) DESC, o.created_at DESC
    LIMIT ${limit} OFFSET ${offset}`;
  return c.json({
    organizations: rows.map((r) => ({
      ...orgOut(r),
      ownerEmail: r.owner_email ?? null,
      memberCount: Number(r.member_count),
      recordCount: Number(r.record_count),
    })),
    total: rows.length ? Number(rows[0].total) : 0,
    limit,
    offset,
  });
});

admin.get('/organizations/:id', can('organisations.read'), async (c) => {
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid organisation id.' }, 400);
  const sql = db();
  const [o] = await sql`SELECT o.*, u.email AS owner_email FROM organizations o LEFT JOIN app_users u ON u.id = o.owner_id WHERE o.id = ${id}`;
  if (!o) return c.json({ error: 'Organisation not found.' }, 404);
  const [members, records, history, reps, inst, replies] = await Promise.all([
    sql`SELECT user_id, email, member_role, added_at, suspended_at FROM organization_members WHERE org_id = ${id} ORDER BY added_at`,
    sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'revoked')::int AS revoked FROM authoritative_records WHERE org_id = ${id}`,
    sql`SELECT action, actor_email, actor_role, reason, metadata, result, created_at FROM admin_audit_logs
        WHERE target_type = 'organization' AND target_id = ${id} ORDER BY created_at DESC LIMIT 20`,
    sql`SELECT full_name, job_title, email, phone FROM organization_representatives WHERE org_id = ${id}`,
    sql`SELECT category, accreditation_number, accreditation_authority, official_email_domain FROM institution_profiles WHERE org_id = ${id}`,
    sql`SELECT id, message, created_at FROM organization_review_replies WHERE org_id = ${id} ORDER BY created_at DESC LIMIT 20`,
  ]);
  return c.json({
    organization: { ...orgOut(o), ownerEmail: o.owner_email ?? null },
    members: members.map((m) => ({ userId: m.user_id, email: m.email, memberRole: m.member_role, addedAtIso: iso(m.added_at), pausedAtIso: iso(m.suspended_at) })),
    records: records[0],
    replies: replies.map((r) => ({ id: String(r.id), message: r.message, createdAtIso: iso(r.created_at) })),
    reviewHistory: history.map((h) => ({ ...h, createdAtIso: iso(h.created_at), created_at: undefined })),
    representative: reps[0]
      ? { fullName: reps[0].full_name, jobTitle: reps[0].job_title, email: reps[0].email, phone: reps[0].phone }
      : null,
    institution: inst[0]
      ? {
          category: inst[0].category,
          accreditationNumber: inst[0].accreditation_number,
          accreditationAuthority: inst[0].accreditation_authority,
          officialEmailDomain: inst[0].official_email_domain,
        }
      : null,
  });
});

const DECISIONS: Record<string, { to: (typeof ORG_STATUSES)[number]; from: readonly string[]; permission: Permission }> = {
  start_review: { to: 'under_review', from: ['pending', 'info_requested'], permission: 'organisations.review' },
  approve: { to: 'verified', from: ['pending', 'under_review', 'info_requested', 'rejected'], permission: 'organisations.approve' },
  reject: { to: 'rejected', from: ['pending', 'under_review', 'info_requested'], permission: 'organisations.review' },
  request_info: { to: 'info_requested', from: ['pending', 'under_review'], permission: 'organisations.review' },
  suspend: { to: 'suspended', from: ['verified'], permission: 'organisations.approve' },
  reactivate: { to: 'verified', from: ['suspended'], permission: 'organisations.approve' },
  // The answer "no" to an organisation that asked for its suspension to be lifted.
  keep_suspended: { to: 'suspended', from: ['suspended'], permission: 'organisations.approve' },
  // Revoking ends issuer status for good: profiles, keys and records stop counting.
  revoke: { to: 'revoked', from: ['verified', 'suspended'], permission: 'organisations.approve' },
};

admin.post('/organizations/:id/review', can('organisations.review'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const decision = DECISIONS[String(body.decision)];
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid organisation id.' }, 400);
  if (!decision) return c.json({ error: 'Choose a valid decision: approve, reject, request more information, suspend or reactivate.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [o] = await sql`SELECT id, name, org_type, account_category, verification_status, owner_id, updated_at, reinstatement_requested_at FROM organizations WHERE id = ${id}`;
  if (!o) return c.json({ error: 'Organisation not found.' }, 404);
  const action = `ORG_${String(body.decision).toUpperCase()}`;
  const needed: Permission[] = [decision.permission];
  // Document issuers (institutions, including schools) need institutions.manage to be verified.
  if ((o.org_type === 'educational_institution' || o.account_category === 'institution') && decision.to === 'verified') needed.push('institutions.manage');
  const missing = needed.find((p) => !hasPermission(me.adminRole, p));
  if (missing) {
    await adminAudit(c, action, 'organization', id, { reason, result: 'denied', metadata: { permission: missing } });
    return c.json({ error: 'You do not have permission to make this decision.', permission: missing }, 403);
  }
  if (o.owner_id === me.uid && decision.to === 'verified') {
    await adminAudit(c, action, 'organization', id, { reason, result: 'denied', metadata: { why: 'own_organisation' } });
    return c.json({ error: 'You cannot approve an organisation you own. Another administrator must review it.' }, 403);
  }
  if (!decision.from.includes(String(o.verification_status))) {
    return c.json({ error: `Cannot ${String(body.decision).replace('_', ' ')} an organisation that is ${o.verification_status}.` }, 409);
  }
  const keep = body.decision === 'keep_suspended';
  if (keep && !o.reinstatement_requested_at) return c.json({ error: 'This organisation did not ask for its suspension to be lifted.' }, 409);
  // An approval covers the details the reviewer had on screen, not ones edited since.
  if (decision.to === 'verified' && body.updatedAtIso !== iso(o.updated_at)) {
    return c.json({ error: 'This organisation was changed by someone else. Reload and try again.' }, 409);
  }
  // Conditional update: a concurrent review cannot be silently overwritten.
  const updated = await changeAndAudit(c, sql`
    UPDATE organizations SET verification_status = ${decision.to}, reinstatement_requested_at = NULL, review_reason = ${reason}, reviewed_by = ${me.uid}, reviewed_at = now()
    WHERE id = ${id} AND verification_status = ${o.verification_status} AND (${!keep} OR reinstatement_requested_at IS NOT NULL)
      AND (${decision.to !== 'verified'} OR date_trunc('milliseconds', updated_at) = ${iso(o.updated_at)}::timestamptz) RETURNING id`, action, 'organization', id, {
    reason,
    metadata: { name: o.name, orgType: o.org_type, from: o.verification_status, to: decision.to },
  });
  if (!updated.length) return c.json({ error: 'This organisation was changed by someone else. Reload and try again.' }, 409);
  await later(c, tellOrganisation({ orgId: id, news: keep ? 'still_suspended' : (decision.to as OrgNews), action, target: ['organization', id], name: String(o.name), reason, appUrl: linkOrigin(c.req.url) }));
  const told: Partial<Record<string, string>> = {
    under_review: 'is now under review',
    verified: 'is verified',
    rejected: 'was not verified',
    info_requested: 'needs more information',
    suspended: keep ? 'stays suspended' : 'was suspended',
    revoked: 'is no longer verified',
  };
  if (o.owner_id) {
    const good = decision.to === 'verified' || decision.to === 'under_review';
    await notifyUser(String(o.owner_id), {
      kind: 'organization',
      title: `Your organisation ${told[decision.to]}`,
      // The owner already sees this reason on the organisation page.
      body: good ? `${o.name} ${told[decision.to]}.` : `${o.name}: ${reason}`,
      page: 'organization',
    });
  }
  return c.json({ organization: orgOut(updated[0]) });
});

/** The picture itself: the one on the public page, or the one that waits. */
admin.get('/organizations/:id/logo/:which', can('organisations.read'), async (c) => {
  const id = c.req.param('id');
  const [o] = ID.test(id) ? await db()`SELECT logo_id, logo_waiting_id FROM organizations WHERE id = ${id}` : [];
  return (await logoResponse(id, c.req.param('which') === 'waiting' ? o?.logo_waiting_id : o?.logo_id)) ?? c.json({ error: 'Not found.' }, 404);
});

const LOGO_DECISIONS = {
  approve: { action: 'ORG_LOGO_APPROVE', news: 'logo_approved', title: 'Your logo is approved' },
  refuse: { action: 'ORG_LOGO_REFUSE', news: 'logo_refused', title: 'Your logo was not approved' },
  take_down: { action: 'ORG_LOGO_TAKE_DOWN', news: 'logo_taken_down', title: 'Your logo was taken down' },
} as const;

/** `logoId` is the picture the reviewer had on screen, so one sent since is never approved unseen. */
admin.post('/organizations/:id/logo', can('organisations.approve'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const decision = String(body.decision) as keyof typeof LOGO_DECISIONS;
  const reason = requireReason(body);
  if (!ID.test(id)) return c.json({ error: 'Invalid organisation id.' }, 400);
  if (!Object.hasOwn(LOGO_DECISIONS, decision)) return c.json({ error: 'Choose approve, refuse or take down.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [o] = await sql`SELECT name, owner_id, logo_id, logo_waiting_id FROM organizations WHERE id = ${id}`;
  if (!o) return c.json({ error: 'Organisation not found.' }, 404);
  const { action, news, title } = LOGO_DECISIONS[decision];
  if (decision === 'approve' && o.owner_id === me.uid) {
    await adminAudit(c, action, 'organization', id, { reason, result: 'denied', metadata: { why: 'own_organisation' } });
    return c.json({ error: 'You cannot approve the logo of an organisation you own. Another administrator must review it.' }, 403);
  }
  const logoId = str(body.logoId, 40);
  const change = decision === 'approve'
    ? sql`UPDATE organizations SET logo_id = logo_waiting_id, logo_waiting_id = NULL, logo_waiting_since = NULL, logo_refused_reason = NULL
        WHERE id = ${id} AND logo_waiting_id = ${logoId} AND verification_status = 'verified' AND logo_id IS NOT DISTINCT FROM ${o.logo_id}::text RETURNING id`
    : decision === 'refuse'
      ? sql`UPDATE organizations SET logo_waiting_id = NULL, logo_waiting_since = NULL, logo_refused_reason = ${reason} WHERE id = ${id} AND logo_waiting_id = ${logoId} RETURNING id`
      : sql`UPDATE organizations SET logo_id = NULL, logo_refused_reason = ${reason} WHERE id = ${id} AND logo_id = ${logoId} RETURNING id`;
  const changed = await changeAndAudit(c, change, action, 'organization', id, { reason, metadata: { name: o.name, logo: logoId } });
  if (!changed.length) return c.json({ error: 'This logo has changed or was already decided. Reload and try again.' }, 409);
  await dropLogos(id, decision === 'approve' ? o.logo_id : logoId);
  await later(c, tellOrganisation({ orgId: id, news, action, target: ['organization', id], name: String(o.name), reason, appUrl: linkOrigin(c.req.url) }));
  if (o.owner_id) await notifyUser(String(o.owner_id), { kind: 'organization', title, body: decision === 'approve' ? 'It is now on your public page.' : `${o.name}: ${reason}`, page: 'organization' });
  return c.json({ ok: true });
});

// ─── Organization Upgrade Requests ──────────────────────────────────────────
// Applications hold identity documents, so every route needs organisations.review.

const REQUEST_STATUSES = ['pending_review', 'under_review', 'more_info_required', 'approved', 'rejected', 'withdrawn'];
const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

admin.get('/organization-requests', can('org_requests.read'), async (c) => {
  const { limit, offset } = page(c);
  const status = c.req.query('status') ?? '';
  const st = REQUEST_STATUSES.includes(status) ? [status] : status === 'queue' ? ['pending_review', 'under_review'] : REQUEST_STATUSES;
  const category = c.req.query('category') ?? '';
  const cat = values(APPLICATION_CATEGORIES).includes(category as never) ? category : null;
  const [from, to] = [day(c.req.query('from')), day(c.req.query('to'))];
  const q = str(c.req.query('q'), 120).toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const rows = await db()`
    SELECT a.id, a.reference, a.status, a.category, a.legal_name, a.full_name, a.country, a.region, a.submitted_at, a.updated_at, u.email AS applicant_email, count(*) OVER() AS total
    FROM organization_applications a JOIN app_users u ON u.id = a.user_id
    WHERE a.submitted_at IS NOT NULL AND a.status = ANY(${st})
      AND (${cat}::text IS NULL OR a.category = ${cat})
      AND (${from}::date IS NULL OR a.submitted_at >= ${from}::date)
      AND (${to}::date IS NULL OR a.submitted_at < ${to}::date + 1)
      AND (${like}::text IS NULL OR lower(a.legal_name) LIKE ${like} OR lower(a.full_name) LIKE ${like} OR lower(u.email) LIKE ${like} OR lower(a.reference) LIKE ${like})
    ORDER BY (a.status IN ('pending_review', 'under_review')) DESC, a.submitted_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return c.json({
    requests: rows.map((r) => ({
      id: r.id, reference: r.reference, status: r.status, category: r.category, legalName: r.legal_name, fullName: r.full_name, applicantEmail: r.applicant_email,
      country: r.country, region: r.region, submittedAtIso: iso(r.submitted_at), updatedAtIso: iso(r.updated_at),
    })),
    total: rows.length ? Number(rows[0].total) : 0, limit, offset,
  });
});

async function requestDetail(id: string) {
  const sql = db();
  const [[a], docs, events, notes] = await Promise.all([
    sql`SELECT a.*, u.email AS applicant_email, u.created_at AS account_created_at, u.status AS account_status, r.email AS reviewer_email
        FROM organization_applications a JOIN app_users u ON u.id = a.user_id LEFT JOIN app_users r ON r.id = a.reviewed_by
        WHERE a.id = ${id} AND a.submitted_at IS NOT NULL`,
    sql`SELECT * FROM organization_application_documents WHERE application_id = ${id} ORDER BY created_at`,
    sql`SELECT e.*, u.email AS actor_email FROM organization_application_events e LEFT JOIN app_users u ON u.id = e.actor_id WHERE e.application_id = ${id} ORDER BY e.id`,
    sql`SELECT n.id, n.note, n.created_at, u.email FROM organization_application_notes n LEFT JOIN app_users u ON u.id = n.author_id WHERE n.application_id = ${id} ORDER BY n.id`,
  ]);
  if (!a) return null;
  return {
    row: a,
    request: {
      ...applicationOut(a, docs, events),
      userId: a.user_id, applicantEmail: a.applicant_email, accountCreatedAtIso: iso(a.account_created_at), accountSuspended: a.account_status === 'suspended', reviewedBy: a.reviewer_email ?? null,
      history: events.map((e) => ({ status: e.status, message: e.message ?? null, atIso: iso(e.created_at), byAdmin: e.by_admin === true, actorEmail: e.actor_email ?? null })),
      notes: notes.map((n) => ({ id: String(n.id), note: n.note, author: n.email ?? null, createdAtIso: iso(n.created_at) })),
    },
  };
}

admin.get('/organization-requests/:id', can('org_requests.read'), async (c) => {
  const id = c.req.param('id');
  const d = APPLICATION_ID.test(id) ? await requestDetail(id) : null;
  if (!d) return c.json({ error: 'Application not found.' }, 404);
  // Internal notes and the files themselves are for the people who decide.
  const reviewer = hasPermission(c.get('caller')!.adminRole, 'organisations.review');
  return c.json({ request: reviewer ? d.request : { ...d.request, notes: [] } });
});

admin.get('/organization-requests/:id/documents/:doc', can('organisations.review'), async (c) => {
  const [id, doc] = [c.req.param('id'), c.req.param('doc')];
  if (!APPLICATION_ID.test(id) || !DOCUMENT_ID.test(doc)) return c.json({ error: 'Not found.' }, 404);
  const [d] = await db()`SELECT d.storage_key, d.name FROM organization_application_documents d JOIN organization_applications a ON a.id = d.application_id
    WHERE d.id = ${doc} AND a.id = ${id} AND a.submitted_at IS NOT NULL`;
  const res = d ? await readPrivateFile(String(d.storage_key), String(d.name)) : null;
  if (!res) return c.json({ error: 'Not found.' }, 404);
  await adminAudit(c, 'ORG_REQUEST_DOCUMENT_VIEW', 'organization_application', id, { metadata: { document: doc } });
  return res;
});

admin.post('/organization-requests/:id/notes', can('organisations.review'), async (c) => {
  const id = c.req.param('id');
  const note = str((await readBody(c)).note, 1000);
  if (note.length < 2) return c.json({ error: 'Write a note first.' }, 400);
  if (!APPLICATION_ID.test(id) || !(await requestDetail(id))) return c.json({ error: 'Application not found.' }, 404);
  await db()`INSERT INTO organization_application_notes (application_id, author_id, note) VALUES (${id}, ${c.get('caller')!.uid}, ${note})`;
  await adminAudit(c, 'ORG_REQUEST_NOTE', 'organization_application', id);
  return c.json({ request: (await requestDetail(id))!.request }, 201);
});

admin.post('/organization-requests/:id/decision', can('organisations.review'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const name = body.decision;
  if (!isDecision(name)) return c.json({ error: 'Choose a valid decision.' }, 400);
  const decision = REQUEST_DECISIONS[name];
  const message = str(body.message, 1000);
  if (decision.message && message.length < 5) return c.json({ error: 'Write a message for the applicant, at least 5 characters.', field: 'message' }, 400);
  const d = APPLICATION_ID.test(id) ? await requestDetail(id) : null;
  if (!d) return c.json({ error: 'Application not found.' }, 404);
  const a = d.row;
  const action = `ORG_REQUEST_${name.toUpperCase()}`;
  const refuse = async (error: string, metadata: Record<string, unknown>) => {
    await adminAudit(c, action, 'organization_application', id, { result: 'denied', metadata });
    return c.json({ error }, 403);
  };
  if (a.user_id === me.uid) return refuse('You cannot review your own application. Another administrator must do it.', { why: 'own_application' });
  if (name === 'approve') {
    const needed: Permission[] = ['organisations.approve', ...(isInstitutionCategory(String(a.category)) ? (['institutions.manage'] as const) : [])];
    const missing = needed.find((p) => !hasPermission(me.adminRole, p));
    if (missing) return refuse('You do not have permission to make this decision.', { permission: missing });
  }
  if (!(decision.from as readonly string[]).includes(String(a.status))) return c.json({ error: `This application is ${String(a.status).replaceAll('_', ' ')}, so that is not possible.` }, 409);
  if (Number(body.version) !== Number(a.version)) return c.json({ error: 'This application changed since you opened it. Reload and read it again.', code: 'changed' }, 409);
  const verified = name === 'approve' && body.verified === true;
  let decided: Awaited<ReturnType<typeof decide>>;
  try {
    decided = await decide(a, name, me.uid, message || null, verified);
  } catch (err) {
    if (err instanceof ApplicationError) return c.json({ error: err.message, code: err.code }, err.status);
    throw err;
  }
  const { ok, orgId } = decided;
  if (!ok) return c.json({ error: 'This application changed since you opened it. Reload and read it again.', code: 'changed' }, 409);
  await adminAudit(c, action, 'organization_application', id, {
    reason: message || null,
    metadata: { reference: a.reference, name: a.legal_name, from: a.status, to: decision.to, ...(orgId ? { orgId, verified } : {}) },
  });
  if (orgId) await later(c, tellOrganisation({ orgId, news: 'account_approved', action, target: ['organization', orgId], name: String(a.legal_name), reason: '', appUrl: linkOrigin(c.req.url) }));
  await later(c, tellApplicant({
    uid: String(a.user_id), to: String(a.applicant_email), name: String(a.full_name), event: decision.to, reference: String(a.reference),
    legalName: String(a.legal_name), message: message || null, version: Number(a.version) + 1, appUrl: linkOrigin(c.req.url),
  }));
  return c.json({ request: (await requestDetail(id))!.request });
});

// ─── Issuer verification profiles ───────────────────────────────────────────
// Organisations define how their documents are verified; nothing they define
// is used until an administrator approves it, and approval snapshots the
// definition so later edits need a fresh review.

const PROFILE_STATUSES = ['draft', 'submitted', 'approved', 'rejected', 'suspended'] as const;

admin.get('/issuer-profiles', can('organisations.read'), async (c) => {
  const status = c.req.query('status');
  const st = (PROFILE_STATUSES as readonly string[]).includes(status ?? '') ? status! : null;
  const sql = db();
  const rows = await sql`
    SELECT p.*, COALESCE(o.display_name, o.name) AS org_name, o.verification_status AS org_status, o.owner_id,
           (SELECT count(*)::int FROM issuer_signing_keys k WHERE k.org_id = p.org_id AND k.status = 'active') AS active_keys,
           (SELECT count(*)::int FROM issuer_verification_events e WHERE e.profile_id = p.id AND e.channel <> 'test') AS uses
    FROM issuer_profiles p JOIN organizations o ON o.id = p.org_id
    WHERE (${st}::text IS NULL OR p.status = ${st} OR (${st} = 'approved' AND p.approved_definition IS NOT NULL AND p.status <> 'suspended'))
      AND (p.status <> 'draft' OR p.approved_definition IS NOT NULL)
    ORDER BY (p.status = 'submitted') DESC, p.updated_at DESC LIMIT 100`;
  return c.json({
    profiles: rows.map((r) => ({
      ...profileOut(r),
      organizationStatus: r.org_status,
      activeKeys: r.active_keys,
      uses: r.uses,
    })),
  });
});

const PROFILE_DECISIONS: Record<string, { to: string; from: string[]; permission: Permission }> = {
  approve: { to: 'approved', from: ['submitted'], permission: 'organisations.approve' },
  reject: { to: 'rejected', from: ['submitted'], permission: 'organisations.review' },
  suspend: { to: 'suspended', from: ['approved', 'submitted'], permission: 'organisations.approve' },
  reinstate: { to: 'approved', from: ['suspended'], permission: 'organisations.approve' },
};

admin.post('/issuer-profiles/:id/review', can('organisations.review'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const decision = PROFILE_DECISIONS[String(body.decision)];
  const reason = requireReason(body);
  if (!/^ipf_[a-f0-9]{20}$/.test(id)) return c.json({ error: 'Invalid profile id.' }, 400);
  if (!decision) return c.json({ error: 'Choose approve, reject, suspend or reinstate.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [p] = await sql`
    SELECT p.*, o.owner_id, o.verification_status AS org_status FROM issuer_profiles p JOIN organizations o ON o.id = p.org_id WHERE p.id = ${id}`;
  if (!p) return c.json({ error: 'Profile not found.' }, 404);
  const action = `ISSUER_PROFILE_${String(body.decision).toUpperCase()}`;
  if (!hasPermission(me.adminRole, decision.permission)) {
    await adminAudit(c, action, 'issuer_profile', id, { reason, result: 'denied', metadata: { permission: decision.permission } });
    return c.json({ error: 'You do not have permission to make this decision.', permission: decision.permission }, 403);
  }
  if (p.owner_id === me.uid && decision.to === 'approved') {
    await adminAudit(c, action, 'issuer_profile', id, { reason, result: 'denied', metadata: { why: 'own_organisation' } });
    return c.json({ error: 'You cannot approve a profile of an organisation you own. Another administrator must review it.' }, 403);
  }
  // A live copy can be taken out whatever happens to the draft next to it.
  const suspendsLive = decision.to === 'suspended' && p.approved_definition && p.status !== 'suspended';
  if (!suspendsLive && !decision.from.includes(String(p.status))) return c.json({ error: `Cannot ${body.decision} a profile that is ${p.status}.` }, 409);
  if (decision.to === 'approved' && p.org_status !== 'verified') {
    return c.json({ error: 'The organisation itself must be verified before its profiles can be approved.' }, 409);
  }
  if (decision.to === 'approved' && body.updatedAtIso !== iso(p.updated_at)) {
    return c.json({ error: 'This profile was changed by someone else. Reload and try again.' }, 409);
  }
  const entry = { reason, metadata: { name: p.name, orgId: p.org_id, from: p.status, to: decision.to }, fromRow: { version: 'approved_version' } };
  let updated;
  if (String(body.decision) === 'approve') {
    let definition;
    try {
      definition = validateDefinition(p.definition);
    } catch (e) {
      if (e instanceof ProfileValidationError) return c.json({ error: `The profile is not valid: ${e.message}` }, 400);
      throw e;
    }
    updated = await changeAndAudit(c, sql`
      UPDATE issuer_profiles SET status = 'approved', approved_definition = ${JSON.stringify(definition)}::jsonb,
        approved_name = name, approved_document_category = document_category,
        approved_version = approved_version + 1, approved_at = now(), review_reason = ${reason}, reviewed_by = ${me.uid},
        reviewed_at = now(), updated_at = now()
      WHERE id = ${id} AND status = ${p.status} AND date_trunc('milliseconds', updated_at) = ${iso(p.updated_at)}::timestamptz RETURNING *`, action, 'issuer_profile', id, entry);
  } else if (String(body.decision) === 'reinstate' && !p.approved_definition) {
    return c.json({ error: 'This profile was never approved; review it instead.' }, 409);
  } else {
    updated = await changeAndAudit(c, sql`
      UPDATE issuer_profiles SET status = ${decision.to}, review_reason = ${reason}, reviewed_by = ${me.uid}, reviewed_at = now(), updated_at = now()
      WHERE id = ${id} AND status = ${p.status} AND date_trunc('milliseconds', updated_at) = ${iso(p.updated_at)}::timestamptz RETURNING *`, action, 'issuer_profile', id, entry);
  }
  if (!updated.length) return c.json({ error: 'This profile was changed by someone else. Reload and try again.' }, 409);
  await later(c, tellOrganisation({ orgId: String(p.org_id), news: `profile_${decision.to}` as OrgNews, action, target: ['issuerProfile', id], name: String(p.name), reason, appUrl: linkOrigin(c.req.url) }));
  if (p.owner_id) {
    await notifyUser(String(p.owner_id), {
      kind: 'organization',
      title: `Issuer profile ${decision.to === 'rejected' ? 'not approved' : decision.to}`,
      body: decision.to === 'approved' ? `${p.name} is approved and can now be used to verify your documents.` : `${p.name}: ${reason}`,
      page: 'organization',
    });
  }
  return c.json({ profile: profileOut(updated[0]) });
});

// ─── Community reports: moderation ─────────────────────────────────────────
// A report never becomes threat intelligence by itself. Moderators review the
// report and, separately, confirm or reject the indicator it points at; only
// confirmed indicators are used by the verification engine.

const REPORT_STATUSES = ['submitted', 'needs_info', 'approved', 'rejected', 'duplicate', 'escalated'] as const;

admin.get('/community/reports', can('community.read'), async (c) => {
  const status = c.req.query('status');
  const st = (REPORT_STATUSES as readonly string[]).includes(status ?? '') ? status! : null;
  const sql = db();
  const [rows, [counts]] = await Promise.all([
    sql`
      SELECT r.*, u.email AS reporter_email,
             (SELECT count(*)::int FROM community_reports x WHERE x.reporter_id = r.reporter_id) AS reporter_total,
             (SELECT count(*)::int FROM community_reports x WHERE x.reporter_id = r.reporter_id AND x.status = 'rejected') AS reporter_rejected,
             EXISTS (SELECT 1 FROM community_reporter_bans b WHERE b.user_id = r.reporter_id) AS reporter_banned,
             i.id AS ind_id, i.kind AS ind_kind, i.value_normalized AS ind_value, i.status AS ind_status,
             i.report_count AS ind_reports, i.distinct_reporters AS ind_reporters
      FROM community_reports r
      JOIN app_users u ON u.id = r.reporter_id
      LEFT JOIN community_indicators i ON i.id = r.indicator_id
      WHERE (${st}::text IS NULL OR r.status = ${st})
      ORDER BY (r.status IN ('submitted', 'escalated')) DESC, COALESCE(i.distinct_reporters, 0) DESC, r.created_at DESC
      LIMIT 100`,
    sql`SELECT count(*) FILTER (WHERE status = 'submitted')::int AS submitted,
               count(*) FILTER (WHERE status = 'escalated')::int AS escalated,
               count(*) FILTER (WHERE status = 'needs_info')::int AS needs_info
        FROM community_reports`,
  ]);
  return c.json({
    counts,
    reports: rows.map((r) => ({
      id: r.id,
      category: r.category,
      subjectKind: r.subject_kind,
      subject: r.subject_value,
      description: r.description,
      evidenceText: r.evidence_text,
      evidenceFiles: (r.evidence_files as unknown[]).length,
      visibility: r.visibility,
      status: r.status,
      duplicateOf: r.duplicate_of,
      publicSummary: r.public_summary,
      suggestedSummary: redactPII(String(r.description)).slice(0, 600),
      moderatorNote: r.moderator_note,
      createdAtIso: iso(r.created_at),
      reviewedAtIso: iso(r.reviewed_at),
      reporter: {
        id: r.reporter_id,
        email: r.reporter_email,
        total: r.reporter_total,
        rejected: r.reporter_rejected,
        banned: r.reporter_banned,
      },
      indicator: r.ind_id
        ? { id: r.ind_id, kind: r.ind_kind, value: r.ind_value, status: r.ind_status, reports: r.ind_reports, reporters: r.ind_reporters }
        : null,
    })),
  });
});

admin.get('/community/reports/:id/evidence/:n', can('threats.manage'), async (c) => {
  const id = c.req.param('id');
  const n = Number(c.req.param('n'));
  if (!/^crp_[a-f0-9]{20}$/.test(id) || !Number.isInteger(n) || n < 0 || n > 2) return c.json({ error: 'Not found.' }, 404);
  const [r] = await db()`SELECT evidence_files FROM community_reports WHERE id = ${id}`;
  const key = (r?.evidence_files as Array<{ key: string }> | undefined)?.[n]?.key;
  const res = key ? await readEvidence(key) : null;
  if (!res) return c.json({ error: 'Not found.' }, 404);
  await adminAudit(c, 'COMMUNITY_EVIDENCE_VIEW', 'community_report', id, { metadata: { file: n } });
  return res;
});

const REPORT_DECISIONS: Record<string, { to: (typeof REPORT_STATUSES)[number]; from: string[] }> = {
  approve: { to: 'approved', from: ['submitted', 'needs_info', 'escalated'] },
  reject: { to: 'rejected', from: ['submitted', 'needs_info', 'escalated', 'approved'] },
  duplicate: { to: 'duplicate', from: ['submitted', 'needs_info', 'escalated'] },
  request_info: { to: 'needs_info', from: ['submitted', 'escalated'] },
  escalate: { to: 'escalated', from: ['submitted', 'needs_info'] },
};

/** What the reporter is told. Escalation is internal, so it isn't listed. */
const REPORT_OUTCOME: Record<string, { title: string; body: (what: string) => string }> = {
  approve: { title: 'Your report was approved', body: (w) => `Thank you. Your ${w} report was approved by our moderators.` },
  reject: { title: 'Your report was not accepted', body: (w) => `A moderator reviewed your ${w} report and did not accept it.` },
  duplicate: { title: 'Your report was already covered', body: (w) => `Your ${w} report matches one we already have, so we joined them.` },
  request_info: { title: 'Your report needs more information', body: (w) => `A moderator needs more details about your ${w} report.` },
};

/** Recount an indicator from its non-rejected reports (status is only raised automatically to corroborated). */
async function recountIndicator(indicatorId: string) {
  await db()`
    UPDATE community_indicators i SET report_count = s.reports, distinct_reporters = s.reporters,
      status = CASE WHEN i.status = 'unreviewed' AND s.reporters >= ${CORROBORATION_THRESHOLD} THEN 'corroborated'
                    WHEN i.status = 'corroborated' AND s.reporters < ${CORROBORATION_THRESHOLD} THEN 'unreviewed'
                    ELSE i.status END
    FROM (SELECT count(*)::int AS reports, count(DISTINCT reporter_id)::int AS reporters
          FROM community_reports WHERE indicator_id = ${indicatorId} AND status NOT IN ('rejected', 'duplicate')) s
    WHERE i.id = ${indicatorId}`;
}

admin.post('/community/reports/:id/review', can('threats.manage'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const key = String(body.decision);
  const decision = REPORT_DECISIONS[key];
  const reason = requireReason(body);
  if (!/^crp_[a-f0-9]{20}$/.test(id)) return c.json({ error: 'Invalid report id.' }, 400);
  if (!decision) return c.json({ error: 'Choose approve, reject, duplicate, request_info or escalate.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [r] = await sql`SELECT * FROM community_reports WHERE id = ${id}`;
  if (!r) return c.json({ error: 'Report not found.' }, 404);
  if (r.reporter_id === me.uid) {
    await adminAudit(c, `COMMUNITY_REPORT_${key.toUpperCase()}`, 'community_report', id, { reason, result: 'denied', metadata: { why: 'own_report' } });
    return c.json({ error: 'You cannot review your own report. Another moderator must review it.' }, 403);
  }
  if (!decision.from.includes(String(r.status))) return c.json({ error: `Cannot ${key.replace('_', ' ')} a report that is ${r.status}.` }, 409);

  let duplicateOf: string | null = null;
  if (key === 'duplicate') {
    duplicateOf = str(body.duplicateOf, 40);
    if (!/^crp_[a-f0-9]{20}$/.test(duplicateOf) || duplicateOf === id) return c.json({ error: 'Give the id of the original report.' }, 400);
    const [orig] = await sql`SELECT id FROM community_reports WHERE id = ${duplicateOf}`;
    if (!orig) return c.json({ error: 'The original report was not found.' }, 404);
  }
  // Public text is only ever the moderator's redacted summary, and only for public reports.
  let publicSummary: string | null = null;
  if (key === 'approve' && r.visibility === 'public') {
    publicSummary = redactPII(str(body.publicSummary, 600));
    if (publicSummary.length < 10) return c.json({ error: 'Write a short public summary (personal details are removed automatically).' }, 400);
  }
  const note = str(body.noteToReporter, 1000) || null;
  if (key === 'request_info' && !note) return c.json({ error: 'Tell the reporter what information you need.' }, 400);

  const updated = await changeAndAudit(c, sql`
    UPDATE community_reports SET status = ${decision.to}, duplicate_of = ${duplicateOf}, public_summary = ${publicSummary},
      moderator_note = ${note}, reviewed_by = ${me.uid}, reviewed_at = now(), updated_at = now()
    WHERE id = ${id} AND status = ${r.status} RETURNING id`, `COMMUNITY_REPORT_${key.toUpperCase()}`, 'community_report', id, {
    reason,
    metadata: { from: r.status, to: decision.to, category: r.category, indicatorId: r.indicator_id, duplicateOf, public: Boolean(publicSummary) },
  });
  if (!updated.length) return c.json({ error: 'This report was changed by someone else. Reload and try again.' }, 409);
  if (r.indicator_id) await recountIndicator(String(r.indicator_id));
  const outcome = REPORT_OUTCOME[key];
  if (outcome) {
    const what = (REPORT_CATEGORY_LABEL[String(r.category)] ?? 'scam').toLowerCase();
    await notifyUser(String(r.reporter_id), { kind: 'report_update', title: outcome.title, body: `${outcome.body(what)}${note ? ` Moderator: ${note}` : ''}`, page: 'community' });
  }
  return c.json({ ok: true, status: decision.to });
});

const INDICATOR_DECISIONS: Record<string, { to: string; from: string[] }> = {
  confirm: { to: 'confirmed', from: ['unreviewed', 'corroborated'] },
  reject: { to: 'rejected', from: ['unreviewed', 'corroborated', 'confirmed'] },
  reopen: { to: 'unreviewed', from: ['confirmed', 'rejected'] },
};

admin.post('/community/indicators/:id/review', can('threats.manage'), async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  const body = await readBody(c);
  const key = String(body.decision);
  const decision = INDICATOR_DECISIONS[key];
  const reason = requireReason(body);
  if (!/^cin_[a-f0-9]{20}$/.test(id)) return c.json({ error: 'Invalid indicator id.' }, 400);
  if (!decision) return c.json({ error: 'Choose confirm, reject or reopen.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [i] = await sql`SELECT * FROM community_indicators WHERE id = ${id}`;
  if (!i) return c.json({ error: 'Indicator not found.' }, 404);
  if (!decision.from.includes(String(i.status))) return c.json({ error: `Cannot ${key} an indicator that is ${i.status}.` }, 409);
  if (key === 'confirm') {
    // Confirmation needs at least one report the moderator has approved, so a
    // single unreviewed claim can never be published.
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM community_reports WHERE indicator_id = ${id} AND status = 'approved'`;
    if (!n) return c.json({ error: 'Approve at least one report about this first.' }, 409);
    const [own] = await sql`SELECT 1 FROM community_reports WHERE indicator_id = ${id} AND status = 'approved' AND reporter_id <> ${me.uid} LIMIT 1`;
    if (!own) return c.json({ error: 'An indicator backed only by your own reports must be confirmed by another moderator.' }, 403);
  }
  // Who was alerted is not in the entry: the alert is a notification of its own.
  const update = auditedChange(sql`
    UPDATE community_indicators SET status = ${decision.to}, review_note = ${reason}, reviewed_by = ${me.uid}, reviewed_at = now()
    WHERE id = ${id} AND status = ${i.status} RETURNING id`, entryFor(c, `COMMUNITY_INDICATOR_${key.toUpperCase()}`, 'community_indicator', id, {
    reason,
    metadata: { kind: i.kind, value: String(i.value_normalized).slice(0, 200), from: i.status, to: decision.to },
  }));
  // A confirmed scam alerts every account, saved together with the confirmation.
  const [updated] = key === 'confirm' ? await sql.transaction([update, announceConfirmedScam(id)]) : [await update];
  if (!updated.length) return c.json({ error: 'This indicator was changed by someone else. Reload and try again.' }, 409);
  if (key === 'reopen') await recountIndicator(id);
  return c.json({ ok: true, status: decision.to });
});

admin.post('/community/bans', can('threats.manage'), async (c) => {
  const me = c.get('caller')!;
  const body = await readBody(c);
  const userId = str(body.userId, 128);
  const reason = requireReason(body);
  if (!ID.test(userId)) return c.json({ error: 'Invalid user.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  if (userId === me.uid) return c.json({ error: 'You cannot restrict your own account.' }, 400);
  const sql = db();
  const [u] = await sql`SELECT id FROM app_users WHERE id = ${userId}`;
  if (!u) return c.json({ error: 'User not found.' }, 404);
  await changeAndAudit(c, sql`INSERT INTO community_reporter_bans (user_id, reason, banned_by) VALUES (${userId}, ${reason}, ${me.uid})
            ON CONFLICT (user_id) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, created_at = now() RETURNING user_id`, 'COMMUNITY_REPORTER_BAN', 'user', userId, { reason });
  return c.json({ ok: true });
});

admin.delete('/community/bans/:userId', can('threats.manage'), async (c) => {
  const userId = c.req.param('userId');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(userId)) return c.json({ error: 'Invalid user.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const removed = await changeAndAudit(c, db()`DELETE FROM community_reporter_bans WHERE user_id = ${userId} RETURNING user_id`, 'COMMUNITY_REPORTER_UNBAN', 'user', userId, { reason });
  if (!removed.length) return c.json({ error: 'This account is not restricted.' }, 404);
  return c.json({ ok: true });
});

// ─── Verifications ──────────────────────────────────────────────────────────

admin.get('/verifications', can('verifications.read'), async (c) => {
  const { limit, offset } = page(c);
  const type = ['document', 'qr', 'url'].includes(c.req.query('type') ?? '') ? c.req.query('type')! : null;
  const status = str(c.req.query('status'), 40) || null;
  const sql = db();
  // Metadata only: subject titles and report content need verifications.read_content.
  const rows = await sql`
    SELECT v.id, v.reference_id, v.type, v.verification_status, v.risk_score, v.risk_classification, v.org_id, v.created_at,
           v.owner_id, u.email AS owner_email, count(*) OVER() AS total
    FROM verifications v LEFT JOIN app_users u ON u.id = v.owner_id
    WHERE (${type}::text IS NULL OR v.type = ${type}) AND (${status}::text IS NULL OR v.verification_status = ${status})
    ORDER BY v.created_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return c.json({
    verifications: rows.map((v) => ({
      id: v.id,
      referenceId: v.reference_id,
      type: v.type,
      verificationStatus: v.verification_status,
      riskScore: Number(v.risk_score),
      riskClassification: v.risk_classification,
      orgId: v.org_id ?? null,
      ownerId: v.owner_id,
      ownerEmail: v.owner_email ?? null,
      createdAtIso: iso(v.created_at),
    })),
    total: rows.length ? Number(rows[0].total) : 0,
    limit,
    offset,
  });
});

admin.post('/verifications/:id/content', can('verifications.read_content'), async (c) => {
  const id = c.req.param('id');
  const body = await readBody(c);
  const reason = requireReason(body, 10);
  if (!ID.test(id)) return c.json({ error: 'Invalid verification id.' }, 400);
  if (!reason) return c.json({ error: 'State why you need to see this report (at least 10 characters).' }, 400);
  const sql = db();
  const [v] = await sql`SELECT id, reference_id, owner_id, subject_title, summary, report_payload FROM verifications WHERE id = ${id}`;
  if (!v) return c.json({ error: 'Verification not found.' }, 404);
  await adminAudit(c, 'VERIFICATION_CONTENT_VIEW', 'verification', id, { reason, metadata: { referenceId: v.reference_id, ownerId: v.owner_id } });
  return c.json({ id: v.id, referenceId: v.reference_id, subjectTitle: v.subject_title, summary: v.summary, report: v.report_payload });
});

// ─── Audit & activity ───────────────────────────────────────────────────────

/** Who did it, what it was about (an id, a kind or a person's email), which action, and which days (Lagos time). */
function auditFilters(c: Context) {
  const like = (v: string | undefined) => {
    const s = str(v, 120).toLowerCase();
    return s ? `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  };
  const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
  // Codes are written USER_SUSPEND, people search for "user suspend".
  const action = like(c.req.query('action')?.trim().replace(/\s+/g, '_'));
  const [by, about, from, to] = [like(c.req.query('by')), like(c.req.query('about')), day(c.req.query('from')), day(c.req.query('to'))];
  const sql = db();
  return sql`(${by}::text IS NULL OR lower(actor_email) LIKE ${by})
    AND (${about}::text IS NULL OR lower(target_id) LIKE ${about} OR lower(target_type) LIKE ${about}
      OR target_id IN (SELECT id FROM app_users WHERE lower(email) LIKE ${about}))
    AND (${action}::text IS NULL OR lower(action) LIKE ${action})
    AND (${from}::text IS NULL OR created_at >= ${from}::date::timestamp AT TIME ZONE 'Africa/Lagos')
    AND (${to}::text IS NULL OR created_at < (${to}::date + 1)::timestamp AT TIME ZONE 'Africa/Lagos')`;
}

admin.get('/audit-logs', can('audit_logs.read'), async (c) => {
  const { limit, offset } = page(c);
  const result = ['success', 'denied', 'failed'].includes(c.req.query('result') ?? '') ? c.req.query('result')! : null;
  const sql = db();
  const rows = await sql`
    SELECT *, count(*) OVER() AS total FROM admin_audit_logs
    WHERE (${result}::text IS NULL OR result = ${result}) AND ${auditFilters(c)}
    ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return c.json({
    logs: rows.map((r) => ({
      id: r.id,
      actorId: r.actor_id,
      actorEmail: r.actor_email,
      actorRole: r.actor_role,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      reason: r.reason,
      metadata: r.metadata,
      ip: r.ip,
      result: r.result,
      createdAtIso: iso(r.created_at),
    })),
    total: rows.length ? Number(rows[0].total) : 0,
    limit,
    offset,
  });
});

admin.get('/activity', can('audit_logs.read'), async (c) => {
  const { offset } = page(c);
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 25, 1), 250); // the Audit log page loads 250
  const sql = db();
  const rows = await sql`SELECT *, count(*) OVER() AS total FROM audit_logs WHERE ${auditFilters(c)} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`;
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
    total: rows.length ? Number(rows[0].total) : 0,
    limit,
    offset,
  });
});

// ─── Integrations ───────────────────────────────────────────────────────────

admin.get('/integrations', can('integrations.read'), async (c) => {
  const me = c.get('caller')!;
  const refresh = c.req.query('refresh') === '1';
  if (refresh && !hasPermission(me.adminRole, 'integrations.manage')) {
    return c.json({ error: 'You do not have permission to run a live check.', permission: 'integrations.manage' }, 403);
  }
  const settings = await getSettings();
  let providers;
  try {
    providers = (await Promise.all([probeProviderHealth(refresh), probePlatformProviders(refresh)])).flat();
  } catch {
    providers = [...getProviderHealthStatus(), ...(await platformProviderStatus())];
  }
  if (refresh) await adminAudit(c, 'INTEGRATIONS_PROBE', 'integration', 'all', { metadata: { count: providers.length } });
  return c.json({ providers, disabled: settings.providers_disabled, checkedAt: new Date().toISOString() });
});

// ─── Settings ───────────────────────────────────────────────────────────────

admin.get('/settings', can('settings.read'), async (c) => {
  const sql = db();
  const [values, rows] = await Promise.all([
    getSettings(),
    sql`SELECT s.key, s.updated_at, u.email AS updated_by FROM system_settings s LEFT JOIN app_users u ON u.id = s.updated_by`,
  ]);
  const meta = Object.fromEntries(rows.map((r) => [String(r.key), { updatedAtIso: iso(r.updated_at), updatedBy: r.updated_by ?? null }]));
  return c.json({
    settings: (Object.keys(DEFAULT_SETTINGS) as (keyof typeof DEFAULT_SETTINGS)[]).map((key) => ({
      key,
      value: values[key],
      default: DEFAULT_SETTINGS[key],
      ...SETTING_META[key],
      updatedAtIso: meta[key]?.updatedAtIso ?? null,
      updatedBy: meta[key]?.updatedBy ?? null,
    })),
  });
});

admin.put('/settings/:key', can('settings.manage'), async (c) => {
  const me = c.get('caller')!;
  const key = c.req.param('key');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!(key in DEFAULT_SETTINGS)) return c.json({ error: 'Unknown setting.' }, 404);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const checked = validateSetting(key, body.value);
  if (checked.ok === false) return c.json({ error: checked.error }, 400);
  const before = (await getSettings())[key as keyof typeof DEFAULT_SETTINGS];
  const sql = db();
  await changeAndAudit(c, sql`
    INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES (${key}, ${JSON.stringify(checked.value)}::jsonb, ${me.uid}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING key`, 'SETTING_UPDATE', 'setting', key, { reason, metadata: { before, after: checked.value } });
  invalidateSettingsCache();
  return c.json({ key, value: checked.value });
});

// ─── Plans ──────────────────────────────────────────────────────────────────
// One row per plan: in-app check limit plus developer API limits. Changes are
// audited with before/after values and apply on the next request.

const PLAN_SELECT = (sql: ReturnType<typeof db>) => sql`
  SELECT p.*, (
    SELECT count(*) FROM app_users u WHERE effective_plan_id(u.id) = p.id
  )::int AS accounts
  FROM api_plans p
  ORDER BY CASE p.audience WHEN 'personal' THEN 0 WHEN 'organization' THEN 1 ELSE 2 END, p.sort_order, p.price_monthly_kobo`;

admin.get('/plans', can('billing.read'), async (c) => {
  const sql = db();
  const rows = await PLAN_SELECT(sql);
  return c.json({ plans: rows.map(adminPlanOut) });
});

admin.post('/plans', can('billing.manage'), async (c) => {
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const id = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
  if (!PLAN_ID.test(id)) return c.json({ error: 'Plan id must be 2 to 32 lowercase letters, numbers or underscores.', field: 'id' }, 400);
  const v = validatePlan(body);
  if (v.ok === false) return c.json({ error: v.error, field: v.field }, 400);
  const p = v.value;
  const audience = body.audience as Audience;
  if (!(AUDIENCES as readonly string[]).includes(audience)) return c.json({ error: 'Choose who the plan is for.', field: 'audience' }, 400);
  if (p.priceMonthlyKobo === 0) return c.json({ error: 'Each audience already has its free plan. New plans need a price.', field: 'priceMonthly' }, 400);
  const sql = db();
  const rows = await changeAndAudit(c, sql`
    INSERT INTO api_plans (id, audience, name, description, app_monthly_checks, checks_per_minute, checks_per_hour, live_monthly_quota, test_monthly_quota, rate_per_minute, max_upload_mb, max_keys, max_webhooks, sentry_monthly_messages, history_days, max_members, activity_days, active, browser_guard, price_monthly_kobo, price_yearly_kobo, sort_order)
    VALUES (${id}, ${audience}, ${p.name}, ${p.description}, ${p.appMonthlyChecks}, ${p.checksPerMinute}, ${p.checksPerHour}, ${p.liveMonthlyQuota}, ${p.testMonthlyQuota}, ${p.ratePerMinute}, ${p.maxUploadMb}, ${p.maxKeys}, ${p.maxWebhooks}, ${p.sentryMonthlyMessages}, ${p.historyDays}, ${p.maxMembers}, ${p.activityDays}, ${p.active}, ${p.browserGuard}, ${p.priceMonthlyKobo}, ${p.priceYearlyKobo}, ${p.sortOrder})
    ON CONFLICT (id) DO NOTHING RETURNING *`, 'PLAN_CREATE', 'plan', id, { reason, metadata: { after: p } });
  if (!rows.length) return c.json({ error: 'A plan with this id already exists.', field: 'id' }, 409);
  return c.json({ plan: adminPlanOut(rows[0]) }, 201);
});

admin.put('/plans/:id', can('billing.manage'), async (c) => {
  const id = c.req.param('id');
  if (!PLAN_ID.test(id)) return c.json({ error: 'Invalid plan id.' }, 400);
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const v = validatePlan(body);
  if (v.ok === false) return c.json({ error: v.error, field: v.field }, 400);
  const p = v.value;
  const sql = db();
  const [before] = await sql`SELECT * FROM api_plans WHERE id = ${id}`;
  if (!before) return c.json({ error: 'Plan not found.' }, 404);
  if (before.is_default && !p.active) return c.json({ error: 'A free plan cannot be switched off.', field: 'active' }, 409);
  if (before.is_default && p.priceMonthlyKobo > 0) return c.json({ error: 'Free plans stay free. Create a new plan to charge for it.', field: 'priceMonthly' }, 409);
  if (!before.is_default && p.priceMonthlyKobo === 0) return c.json({ error: 'A paid plan needs a price. Switch it off instead.', field: 'priceMonthly' }, 409);
  const browserGuard = body.browserGuard === undefined ? before.browser_guard === true : p.browserGuard;
  const [after] = await changeAndAudit(c, sql`
    UPDATE api_plans SET name = ${p.name}, description = ${p.description}, app_monthly_checks = ${p.appMonthlyChecks},
      checks_per_minute = ${p.checksPerMinute}, checks_per_hour = ${p.checksPerHour},
      live_monthly_quota = ${p.liveMonthlyQuota}, test_monthly_quota = ${p.testMonthlyQuota}, rate_per_minute = ${p.ratePerMinute},
      max_upload_mb = ${p.maxUploadMb}, max_keys = ${p.maxKeys}, max_webhooks = ${p.maxWebhooks}, active = ${p.active},
      browser_guard = ${browserGuard},
      sentry_monthly_messages = ${p.sentryMonthlyMessages}, history_days = ${p.historyDays}, max_members = ${p.maxMembers}, activity_days = ${p.activityDays},
      price_monthly_kobo = ${p.priceMonthlyKobo}, price_yearly_kobo = ${p.priceYearlyKobo}, sort_order = ${p.sortOrder}, updated_at = now()
    WHERE id = ${id} RETURNING *`, 'PLAN_UPDATE', 'plan', id, { reason, metadata: { before: adminPlanOut(before), after: { ...p, browserGuard } } });
  return c.json({ plan: adminPlanOut(after!) });
});

/** Puts a user on a plan by hand (support, pilots). Paid plans will come from billing. */
admin.post('/users/:id/plan', can('billing.manage'), async (c) => {
  const id = c.req.param('id');
  if (!ID.test(id)) return c.json({ error: 'Invalid user id.' }, 400);
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const planId = typeof body.planId === 'string' ? body.planId : '';
  if (!PLAN_ID.test(planId)) return c.json({ error: 'Choose a plan.' }, 400);
  const sql = db();
  const [[user], [plan], [current]] = await Promise.all([
    sql`SELECT email FROM app_users WHERE id = ${id}`,
    sql`SELECT id, name, active FROM api_plans WHERE id = ${planId}`,
    sql`SELECT effective_plan_id(${id}) AS plan_id`,
  ]);
  if (!user) return c.json({ error: 'User not found.' }, 404);
  if (!plan) return c.json({ error: 'Plan not found.' }, 404);
  if (!plan.active) return c.json({ error: 'That plan is switched off. Switch it on first.' }, 409);
  await changeAndAudit(c, sql`
    INSERT INTO api_accounts (user_id, plan_id) VALUES (${id}, ${planId})
    ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, updated_at = now() RETURNING user_id`, 'USER_PLAN_CHANGE', 'user', id, { reason, metadata: { email: user.email, before: current?.plan_id ?? null, after: planId } });
  if (current?.plan_id !== planId) {
    await notifyUser(id, { kind: 'billing', title: 'Your plan was changed', body: `ChekueIT support moved your account to the ${plan.name} plan.`, page: 'billing' });
  }
  return c.json({ ok: true, usage: await appUsageFor(id) });
});

// ─── Billing ────────────────────────────────────────────────────────────────
// Every figure comes from the payments and subscriptions tables. Revenue is
// money actually collected: successful payments less refunds, in kobo.

const SUB_STATUSES = ['active', 'past_due', 'cancelled', 'expired', 'suspended'];
const PAY_STATUSES = ['pending', 'success', 'failed', 'abandoned', 'refunded', 'partially_refunded'];
const SUB_ID = /^sub_[a-f0-9]{24}$/;
const PAY_ID = /^pay_[a-f0-9]{24}$/;

admin.route('/complaints', complaintAdminRoutes({ can, readBody, requireReason, adminAudit, changeAndAudit }));
admin.route('/developer-queue', developerQueueRoutes({ can, readBody, requireReason, adminAudit, changeAndAudit }));
admin.route('/status', statusAdminRoutes({ can, readBody, requireReason, adminAudit, changeAndAudit }));
admin.route('/billing/regional', regionalPricingRoutes({ can, readBody, requireReason, adminAudit, changeAndAudit }));

admin.get('/billing/overview', can('billing.read'), async (c) => {
  const sql = db();
  // One line per currency: amounts in different currencies are never added up.
  const [figures, lost30, lost90, last30, [subs], byPlan, recurring] = await Promise.all([
    revenueFigures(),
    churn(30),
    churn(90),
    last30Rows(),
    sql`
      SELECT
        count(*) FILTER (WHERE s.status = 'active')::int AS active,
        count(*) FILTER (WHERE s.status = 'past_due')::int AS past_due,
        count(*) FILTER (WHERE s.status = 'active' AND s.cancel_at_period_end)::int AS cancelling,
        count(*) FILTER (WHERE s.status = 'suspended')::int AS suspended,
        count(*) FILTER (WHERE s.status IN ('active', 'past_due') AND p.audience = 'personal')::int AS personal,
        count(*) FILTER (WHERE s.status IN ('active', 'past_due') AND p.audience = 'organization')::int AS organization,
        count(*) FILTER (WHERE s.status IN ('active', 'past_due') AND p.audience = 'developer')::int AS developer,
        (SELECT count(*) FROM app_users WHERE email NOT LIKE ${DELETED_LIKE})::int AS accounts
      FROM subscriptions s JOIN api_plans p ON p.id = s.plan_id`,
    sql`
      SELECT p.id, p.name, p.audience, count(s.*) FILTER (WHERE s.status IN ('active', 'past_due'))::int AS subscribers
      FROM api_plans p LEFT JOIN subscriptions s ON s.plan_id = p.id
      WHERE NOT p.is_default GROUP BY p.id ORDER BY p.audience, p.sort_order`,
    sql`
      SELECT s.currency, sum(COALESCE(s.price_minor, CASE WHEN s.billing_interval = 'yearly' THEN p.price_yearly_kobo ELSE p.price_monthly_kobo END)
               / CASE WHEN s.billing_interval = 'yearly' THEN 12.0 ELSE 1 END)::bigint AS mrr
      FROM subscriptions s JOIN api_plans p ON p.id = s.plan_id
      WHERE s.status IN ('active', 'past_due') AND NOT s.cancel_at_period_end GROUP BY 1`,
  ]);
  const inCurrency = (currency: string) => {
    const m = figures.find((r) => r.currency === currency);
    return { gross: m?.gross ?? 0, net: m?.net ?? 0, vat: m?.vat ?? 0, month: m?.month ?? 0, last30: m?.last30 ?? 0, refunded: m?.refunded ?? 0, fees: m?.fees ?? 0, feesUnknown: m?.feesUnknown ?? 0, mrr: Number(recurring.find((r) => r.currency === currency)?.mrr ?? 0) };
  };
  const count = (key: 'paid30d' | 'failed30d' | 'abandoned30d') => figures.reduce((n, r) => n + r[key], 0);
  const naira = inCurrency('NGN');
  const others = [...new Set([...figures, ...recurring].map((r) => String(r.currency)))].filter((x) => x !== 'NGN').sort();
  const paying = subs.active + subs.past_due;
  return c.json({
    providers: allProviders().map((p) => ({ id: p.id, name: p.name, configured: p.configured(), mode: p.mode() })),
    revenue: {
      grossAllKobo: naira.gross,
      netOfVatAllKobo: naira.net,
      vatAllKobo: naira.vat,
      grossThisMonthKobo: naira.month,
      gross30dKobo: naira.last30,
      refundedAllKobo: naira.refunded,
      feesAllKobo: naira.fees,
      feesUnknown: naira.feesUnknown,
      mrrKobo: naira.mrr,
      byMonth: (figures.find((r) => r.currency === 'NGN')?.byMonth ?? []).map((m) => ({ month: m.month, grossKobo: m.gross, payments: m.payments })),
      /** Everything above is naira. The rest, each on its own. */
      otherCurrencies: others.map((currency) => ({ currency, ...inCurrency(currency) })),
    },
    payments: { paid30d: count('paid30d'), failed30d: count('failed30d'), abandoned30d: count('abandoned30d') },
    subscriptions: {
      active: subs.active,
      pastDue: subs.past_due,
      cancelling: subs.cancelling,
      suspended: subs.suspended,
      byAudience: { personal: subs.personal, organization: subs.organization, developer: subs.developer },
      byPlan: byPlan.map((p) => ({ id: String(p.id), name: String(p.name), audience: String(p.audience), subscribers: Number(p.subscribers) })),
    },
    accounts: subs.accounts,
    payingAccounts: paying,
    conversionPercent: subs.accounts ? Math.round((paying / subs.accounts) * 1000) / 10 : 0,
    churn30d: lost30,
    churn90d: lost90,
    /** The last 30 days by kind of payment, audience and payment company, per currency. */
    last30Rows: last30,
  });
});

admin.get('/billing/subscriptions', can('billing.read'), async (c) => {
  const { limit, offset } = page(c);
  const status = c.req.query('status');
  const st = SUB_STATUSES.includes(status ?? '') ? status! : null;
  const audience = c.req.query('audience');
  const aud = AUDIENCES.includes(audience as Audience) ? audience! : null;
  const q = str(c.req.query('q'), 120).toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const sql = db();
  const rows = await sql`
    SELECT s.*, u.email, u.display_name, u.account_type, p.name AS plan_name, p.audience,
           COALESCE(s.price_minor, CASE WHEN s.billing_interval = 'yearly' THEN p.price_yearly_kobo ELSE p.price_monthly_kobo END) AS price_kobo,
           pp.name AS pending_plan_name, count(*) OVER() AS total
    FROM subscriptions s JOIN app_users u ON u.id = s.user_id JOIN api_plans p ON p.id = s.plan_id
    LEFT JOIN api_plans pp ON pp.id = s.pending_plan_id
    WHERE (${st}::text IS NULL OR s.status = ${st})
      AND (${aud}::text IS NULL OR p.audience = ${aud})
      AND (${like}::text IS NULL OR lower(u.email) LIKE ${like} OR lower(u.display_name) LIKE ${like})
    ORDER BY s.updated_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return c.json({
    subscriptions: rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      email: String(r.email),
      displayName: String(r.display_name),
      accountType: (r.account_type as string | null) ?? null,
      planId: String(r.plan_id),
      planName: String(r.plan_name),
      audience: String(r.audience),
      interval: String(r.billing_interval),
      priceKobo: Number(r.price_kobo),
      currency: String(r.currency),
      status: String(r.status),
      currentPeriodEndIso: iso(r.current_period_end),
      cancelAtPeriodEnd: r.cancel_at_period_end === true,
      pendingPlanName: (r.pending_plan_name as string | null) ?? null,
      graceUntilIso: r.grace_until ? iso(r.grace_until) : null,
      card: r.card_last4 ? `${r.card_brand ?? 'Card'} •••• ${r.card_last4}` : null,
      renewalAttempts: Number(r.renewal_attempts),
      suspendedReason: (r.suspended_reason as string | null) ?? null,
      createdAtIso: iso(r.created_at),
    })),
    total: rows.length ? Number(rows[0].total) : 0,
    limit,
    offset,
  });
});

admin.get('/billing/payments', can('billing.read'), async (c) => {
  const { limit, offset } = page(c);
  const status = c.req.query('status');
  const st = PAY_STATUSES.includes(status ?? '') ? status! : null;
  const q = str(c.req.query('q'), 120).toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const sql = db();
  const rows = await sql`
    SELECT p.*, pl.name AS plan_name, u.email, i.id AS invoice_id, i.number AS invoice_number, count(*) OVER() AS total
    FROM payments p JOIN app_users u ON u.id = p.user_id JOIN api_plans pl ON pl.id = p.plan_id
    LEFT JOIN invoices i ON i.payment_id = p.id
    WHERE (${st}::text IS NULL OR p.status = ${st})
      AND (${like}::text IS NULL OR lower(u.email) LIKE ${like} OR lower(p.reference) LIKE ${like} OR lower(COALESCE(i.number, '')) LIKE ${like})
    ORDER BY p.created_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return c.json({
    payments: rows.map((r) => ({ ...paymentOut(r), feeKobo: r.fee_kobo === null ? null : Number(r.fee_kobo), userId: String(r.user_id), email: String(r.email) })),
    total: rows.length ? Number(rows[0].total) : 0,
    limit,
    offset,
  });
});

admin.get('/billing/invoices/:id', can('billing.read'), async (c) => {
  const id = c.req.param('id');
  if (!/^inv_[a-f0-9]{24}$/.test(id)) return c.json({ error: 'Invoice not found.' }, 404);
  const sql = db();
  const [i] = await sql`
    SELECT i.*, p.reference, p.provider, p.channel, p.paid_at, p.status AS payment_status, p.refunded_kobo
    FROM invoices i JOIN payments p ON p.id = i.payment_id WHERE i.id = ${id}`;
  if (!i) return c.json({ error: 'Invoice not found.' }, 404);
  const settings = await getSettings();
  return c.json({ invoice: invoiceOut(i), seller: { name: 'ChekueIT', supportEmail: settings.support_email || null } });
});

/** Re-checks a payment with the company that took it and applies it if it succeeded (reconciliation). */
admin.post('/billing/payments/:id/verify', can('billing.manage'), async (c) => {
  const id = c.req.param('id');
  if (!PAY_ID.test(id)) return c.json({ error: 'Payment not found.' }, 404);
  const sql = db();
  const [p] = await sql`SELECT reference, status, provider FROM payments WHERE id = ${id}`;
  if (!p) return c.json({ error: 'Payment not found.' }, 404);
  try {
    const outcome = await settleByReference(String(p.reference));
    await adminAudit(c, 'PAYMENT_RECONCILE', 'payment', id, { metadata: { reference: p.reference, before: p.status, outcome } });
    return c.json({ outcome });
  } catch (err) {
    console.error('[admin] reconcile failed:', err);
    return c.json({ error: `${billingProvider(p.provider).name} could not be reached. Try again.` }, 502);
  }
});

/** Full refund through the company that took the payment. Optionally ends the subscription the payment paid for. */
admin.post('/billing/payments/:id/refund', can('billing.manage'), async (c) => {
  const id = c.req.param('id');
  if (!PAY_ID.test(id)) return c.json({ error: 'Payment not found.' }, 404);
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [p] = await sql`SELECT * FROM payments WHERE id = ${id}`;
  if (!p) return c.json({ error: 'Payment not found.' }, 404);
  if (p.status !== 'success') return c.json({ error: 'Only a successful payment that has not been refunded can be refunded.' }, 409);
  let r: Awaited<ReturnType<BillingProvider['refund']>>;
  try {
    r = await billingProvider(p.provider).refund({ reference: String(p.reference), providerRef: p.provider_ref as string | null });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await adminAudit(c, 'PAYMENT_REFUND', 'payment', id, { reason, metadata: { reference: p.reference, error: msg }, result: 'failed' }).catch(() => {});
    return c.json({ error: `${billingProvider(p.provider).name} refused the refund: ${msg}` }, 502);
  }
  // From here the money is on its way back: a problem on our side must not read as a refusal.
  try {
    // Paddle reviews refunds first; its webhook records the refund once approved.
    if (r.status !== 'pending_approval') await sql`UPDATE payments SET refunded_kobo = total_kobo, status = 'refunded', updated_at = now() WHERE id = ${id} AND status = 'success'`;
    let ended = false;
    if (body.endSubscription === true) {
      const rows = await sql`
        UPDATE subscriptions SET status = 'cancelled', ended_at = now(), cancel_at_period_end = false, updated_at = now()
        WHERE user_id = ${p.user_id} AND status IN ('active', 'past_due') AND current_period_end = ${p.period_end} RETURNING id`;
      ended = rows.length > 0;
    }
    if (r.status !== 'pending_approval') await later(c, tellRefunded(p, Number(p.total_kobo)));
    await adminAudit(c, 'PAYMENT_REFUND', 'payment', id, { reason, metadata: { reference: p.reference, amountKobo: Number(p.total_kobo), currency: p.currency, providerStatus: r.status, subscriptionEnded: ended } });
    return c.json({ ok: true, providerStatus: r.status, subscriptionEnded: ended });
  } catch (err) {
    console.error(`[billing] refund of ${p.reference} was accepted but not fully saved:`, err);
    await tellAdmins(`refund_unsaved:${id}`, 'A refund was accepted but not saved', `${billingProvider(p.provider).name} accepted the refund of ${p.reference}, but ChekueIT could not record all of it. Do not refund it again. Check the payment and its subscription.`).catch(() => {});
    return c.json({ error: `${billingProvider(p.provider).name} accepted the refund, but ChekueIT could not save all of it. Do not refund it again. Reload and check the payment and its subscription.`, code: 'refund_accepted' }, 500);
  }
});

admin.post('/billing/subscriptions/:id/suspend', can('billing.manage'), async (c) => {
  const id = c.req.param('id');
  if (!SUB_ID.test(id)) return c.json({ error: 'Subscription not found.' }, 404);
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [s] = await changeAndAudit(c, sql`
    UPDATE subscriptions SET status = 'suspended', suspended_reason = ${reason.slice(0, 500)}, updated_at = now()
    WHERE id = ${id} AND status IN ('active', 'past_due') RETURNING user_id, status`, 'SUBSCRIPTION_SUSPEND', 'subscription', id, { reason, fromRow: { userId: 'user_id' } });
  if (!s) return c.json({ error: 'Only an active or past-due subscription can be suspended.' }, 409);
  await later(c, tellAccount(String(s.user_id), 'plan_suspended', ACCOUNT_NEWS.plan_suspended(reason), linkOrigin(c.req.url)));
  return c.json({ ok: true });
});

admin.post('/billing/subscriptions/:id/unsuspend', can('billing.manage'), async (c) => {
  const id = c.req.param('id');
  if (!SUB_ID.test(id)) return c.json({ error: 'Subscription not found.' }, 404);
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  // Back to active if the paid period is still running, else it simply ends.
  const [s] = await changeAndAudit(c, sql`
    UPDATE subscriptions SET status = CASE WHEN current_period_end > now() THEN 'active' ELSE 'expired' END,
      ended_at = CASE WHEN current_period_end > now() THEN NULL ELSE now() END,
      suspended_reason = NULL, updated_at = now()
    WHERE id = ${id} AND status = 'suspended' RETURNING user_id, status`, 'SUBSCRIPTION_UNSUSPEND', 'subscription', id, { reason, fromRow: { userId: 'user_id', status: 'status' } });
  if (!s) return c.json({ error: 'That subscription is not suspended.' }, 409);
  const news = s.status === 'active' ? 'plan_restored' : 'plan_ended';
  await later(c, tellAccount(String(s.user_id), news, ACCOUNT_NEWS[news](), linkOrigin(c.req.url)));
  return c.json({ ok: true, status: s.status });
});

// ─── Administrators & roles ─────────────────────────────────────────────────

admin.get('/admins', can('admins.manage'), async (c) => {
  const sql = db();
  const rows = await sql`
    SELECT ar.user_id, ar.role, ar.granted_at, (ac.user_id IS NOT NULL) AS has_credentials, u.email, u.display_name, u.status, g.email AS granted_by_email
    FROM admin_roles ar JOIN app_users u ON u.id = ar.user_id LEFT JOIN app_users g ON g.id = ar.granted_by
    LEFT JOIN admin_credentials ac ON ac.user_id = ar.user_id
    ORDER BY ar.granted_at`;
  return c.json({
    admins: rows.map((r) => ({
      userId: r.user_id,
      role: r.role,
      email: r.email,
      displayName: r.display_name,
      status: r.status,
      grantedBy: r.granted_by_email ?? null,
      grantedAtIso: iso(r.granted_at),
      hasCredentials: r.has_credentials === true,
      permissions: permissionsFor(isAdminRole(r.role) ? r.role : null),
    })),
    roles: ADMIN_ROLES.map((role) => ({ role, permissions: permissionsFor(role) })),
  });
});

admin.put('/admins/:userId', can('admins.manage'), async (c) => {
  const me = c.get('caller')!;
  const userId = c.req.param('userId');
  const body = await readBody(c);
  const role = body.role;
  const reason = requireReason(body);
  if (!ID.test(userId)) return c.json({ error: 'Invalid user id.' }, 400);
  if (!isAdminRole(role)) return c.json({ error: 'Unknown role.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  if (userId === me.uid) {
    await adminAudit(c, 'ADMIN_ROLE_SET', 'user', userId, { reason, result: 'denied', metadata: { role, why: 'self' } });
    return c.json({ error: 'You cannot change your own role.' }, 400);
  }
  if (role === 'SUPER_ADMIN') {
    await adminAudit(c, 'ADMIN_ROLE_SET', 'user', userId, { reason, result: 'denied', metadata: { role, why: 'super_admin_via_api' } });
    return c.json({ error: 'The Super admin role can only be granted by the platform owner, not from the dashboard.' }, 403);
  }
  const sql = db();
  const [target] = await sql`SELECT u.id, u.email, u.status, ar.role FROM app_users u LEFT JOIN admin_roles ar ON ar.user_id = u.id WHERE u.id = ${userId}`;
  if (!target) return c.json({ error: 'User not found. They must sign in once before they can be given a role.' }, 404);
  if (target.status === 'suspended') return c.json({ error: 'Reactivate this account before giving it a role.' }, 409);
  try {
    await changeAndAudit(c, sql`
      INSERT INTO admin_roles (user_id, role, granted_by, granted_at) VALUES (${userId}, ${role}, ${me.uid}, now())
      ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, granted_by = EXCLUDED.granted_by, granted_at = now() RETURNING user_id`, 'ADMIN_ROLE_SET', 'user', userId, { reason, metadata: { email: target.email, from: target.role ?? null, to: role } });
  } catch (err) {
    // keep_one_super_admin trigger: demoting the last SUPER_ADMIN.
    await adminAudit(c, 'ADMIN_ROLE_SET', 'user', userId, { reason, result: 'failed', metadata: { role, error: String((err as Error).message).slice(0, 200) } });
    return c.json({ error: 'This change would leave the platform without a Super admin.' }, 409);
  }
  if (target.role !== role) await later(c, tellAccount(userId, 'role_given', ACCOUNT_NEWS.role_given(ROLE_LABEL[role]), linkOrigin(c.req.url)));
  return c.json({ ok: true });
});

admin.delete('/admins/:userId', can('admins.manage'), async (c) => {
  const me = c.get('caller')!;
  const userId = c.req.param('userId');
  const body = await readBody(c);
  const reason = requireReason(body);
  if (!ID.test(userId)) return c.json({ error: 'Invalid user id.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  if (userId === me.uid) {
    await adminAudit(c, 'ADMIN_ROLE_REMOVE', 'user', userId, { reason, result: 'denied', metadata: { why: 'self' } });
    return c.json({ error: 'You cannot remove your own role.' }, 400);
  }
  const sql = db();
  try {
    // Their admin sign-in goes with the role: given one again, they create a new one.
    const [rows] = await sql.transaction([
      auditedChange(sql`DELETE FROM admin_roles WHERE user_id = ${userId} RETURNING role`, entryFor(c, 'ADMIN_ROLE_REMOVE', 'user', userId, { reason }), { from: 'role' }),
      sql`DELETE FROM admin_credentials WHERE user_id = ${userId}`,
      sql`DELETE FROM admin_sessions WHERE user_id = ${userId}`,
    ]);
    if (!rows.length) return c.json({ error: 'This user has no admin role.' }, 404);
  } catch (err) {
    await adminAudit(c, 'ADMIN_ROLE_REMOVE', 'user', userId, { reason, result: 'failed', metadata: { error: String((err as Error).message).slice(0, 200) } });
    return c.json({ error: 'This change would leave the platform without a Super admin.' }, 409);
  }
  await later(c, tellAccount(userId, 'role_removed', ACCOUNT_NEWS.role_removed(), linkOrigin(c.req.url)));
  return c.json({ ok: true });
});

/** Forgotten password: clears another admin's sign-in so they create a new one. */
admin.delete('/admins/:userId/credentials', can('admins.manage'), async (c) => {
  const userId = c.req.param('userId');
  const reason = requireReason(await readBody(c));
  if (!ID.test(userId)) return c.json({ error: 'Invalid user id.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const sql = db();
  const [target] = await sql`SELECT role FROM admin_roles WHERE user_id = ${userId}`;
  if (!target) return c.json({ error: 'This user has no admin role.' }, 404);
  if (target.role === 'SUPER_ADMIN') {
    await adminAudit(c, 'ADMIN_CREDENTIALS_RESET', 'user', userId, { reason, result: 'denied', metadata: { why: 'super_admin' } });
    return c.json({ error: 'A Super admin sign-in can only be reset by the platform owner.' }, 403);
  }
  await sql.transaction([
    sql`DELETE FROM admin_credentials WHERE user_id = ${userId}`,
    sql`DELETE FROM admin_sessions WHERE user_id = ${userId}`,
    auditEntry(entryFor(c, 'ADMIN_CREDENTIALS_RESET', 'user', userId, { reason })),
  ]);
  return c.json({ ok: true });
});

// ─── Support / feedback ─────────────────────────────────────────────────────

admin.get('/feedback', can('support.read'), async (c) => {
  const { limit, offset } = page(c);
  const status = ['new', 'reviewed', 'resolved'].includes(c.req.query('status') ?? '') ? c.req.query('status')! : null;
  const sql = db();
  const rows = await sql`
    SELECT f.*, u.email AS submitter_email, count(*) OVER() AS total
    FROM feedback f LEFT JOIN app_users u ON u.id = f.submitter_id
    WHERE (${status}::text IS NULL OR f.status = ${status})
    ORDER BY (f.status = 'new') DESC, f.created_at DESC LIMIT ${limit} OFFSET ${offset}`;
  return c.json({
    feedback: rows.map((f) => ({
      id: f.id,
      category: f.category,
      priority: f.severity_or_priority,
      subject: f.subject,
      message: f.message,
      pageContext: f.page_context,
      status: f.status,
      contactEmail: f.contact_email ?? f.submitter_email ?? null,
      createdAtIso: iso(f.created_at),
    })),
    total: rows.length ? Number(rows[0].total) : 0,
    limit,
    offset,
  });
});

admin.patch('/feedback/:id', can('support.update'), async (c) => {
  const id = c.req.param('id');
  const body = await readBody(c);
  if (!ID.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  if (!['new', 'reviewed', 'resolved'].includes(String(body.status))) return c.json({ error: 'Invalid status.' }, 400);
  const sql = db();
  const [before] = await sql`SELECT status FROM feedback WHERE id = ${id}`;
  if (!before) return c.json({ error: 'Not found.' }, 404);
  await changeAndAudit(c, sql`UPDATE feedback SET status = ${String(body.status)} WHERE id = ${id} RETURNING id`, 'FEEDBACK_STATUS', 'feedback', id, { metadata: { from: before.status, to: body.status } });
  return c.json({ ok: true });
});

// ─── Experience feedback (ratings) ─────────────────────────────────────────

const ANALYSED_MAX = 5000;
const RATING_GROUPS: Record<string, number[]> = { low: [1, 2], positive: [4, 5], '1': [1], '2': [2], '3': [3], '4': [4], '5': [5] };
function feedbackFilter(c: Context): FeedbackFilter {
  const type = c.req.query('type') ?? '';
  const rating = c.req.query('rating') ?? '';
  const status = c.req.query('status') ?? '';
  const q = str(c.req.query('q'), 120).toLowerCase();
  return {
    type: Object.hasOwn(CATEGORY_QUESTIONS, type) ? type : null,
    ratings: Object.hasOwn(RATING_GROUPS, rating) ? RATING_GROUPS[rating] : [1, 2, 3, 4, 5],
    status: status === 'new' || status === 'reviewed' ? status : null,
    from: day(c.req.query('from')), to: day(c.req.query('to')),
    like: q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null,
  };
}

admin.get('/experience', can('user_feedback.read'), async (c) => {
  const { limit, offset } = page(c);
  const { rows, total } = await listFeedback(feedbackFilter(c), limit, offset);
  return c.json({ feedback: rows.map(feedbackOut), total, limit, offset });
});

admin.get('/experience/summary', can('user_feedback.read'), async (c) => {
  const f = feedbackFilter(c);
  const [{ rows, total }, results, prompts] = await Promise.all([listFeedback(f, ANALYSED_MAX, 0), resultFeedback(f.from, f.to), promptStats()]);
  return c.json({ summary: summarise(rows.map(feedbackOut)), matching: total, results, prompts });
});

admin.get('/experience/export', can('user_feedback.manage'), async (c) => {
  const { rows } = await listFeedback(feedbackFilter(c), ANALYSED_MAX, 0);
  await adminAudit(c, 'EXPERIENCE_FEEDBACK_EXPORT', 'experience_feedback', '-', { metadata: { rows: rows.length } });
  // No names or email addresses in the file.
  const csv = toCsv([
    ['Date', 'Account type', 'Rating', 'Expectations', 'Ease of use', 'Helpfulness', 'Recommend', 'Likes most', 'Could improve', 'Wants next', 'Comments', 'Account type answers'],
    ...rows.map(feedbackOut).map((r) => [
      r.createdAtIso, r.accountType, r.overallRating, r.expectationLevel, r.easeOfUse, r.helpfulness, r.recommendation, r.favouriteFeatures, r.improvementSuggestions, r.requestedFeatures, r.additionalComments,
      CATEGORY_QUESTIONS[r.accountType].filter((q) => r.categoryResponses[q.id] !== undefined).map((q) => `${q.label} ${r.categoryResponses[q.id]}`).join('\n'),
    ]),
  ]);
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="feedback.csv"', 'Cache-Control': 'private, no-store' } });
});

admin.patch('/experience/:id', can('user_feedback.manage'), async (c) => {
  const id = c.req.param('id');
  const { status } = await readBody(c);
  if (status !== 'new' && status !== 'reviewed') return c.json({ error: 'Invalid status.' }, 400);
  const rows = FEEDBACK_ID.test(id) ? await changeAndAudit(c, db()`UPDATE experience_feedback SET status = ${status}, updated_at = now() WHERE id = ${id} RETURNING id`, 'EXPERIENCE_FEEDBACK_STATUS', 'experience_feedback', id, { metadata: { to: status } }) : [];
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  return c.json({ ok: true });
});

// ─── Announcements: a notification to every account ─────────────────────────

admin.get('/announcements', can('announcements.read'), async (c) => c.json({ announcements: await listAnnouncements() }));

admin.post('/announcements', can('announcements.manage'), async (c) => {
  const body = await readBody(c);
  const reason = requireReason(body);
  const title = str(body.title, 200);
  const text = str(body.body, 1000);
  if (title.length < 3 || title.length > 100) return c.json({ error: 'The title must be 3 to 100 characters.', field: 'title' }, 400);
  if (text.length < 10 || text.length > 500) return c.json({ error: 'The message must be 10 to 500 characters.', field: 'body' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const id = await sendAnnouncement(title, text, c.get('caller')!.uid);
  await adminAudit(c, 'ANNOUNCEMENT_SEND', 'notification', id, { reason, metadata: { title, body: text } });
  return c.json({ id }, 201);
});

admin.delete('/announcements/:id', can('announcements.manage'), async (c) => {
  const id = c.req.param('id');
  const reason = requireReason(await readBody(c));
  if (!/^ntf_[a-f0-9]{20}$/.test(id)) return c.json({ error: 'Invalid id.' }, 400);
  if (!reason) return c.json({ error: 'A reason of at least 5 characters is required.' }, 400);
  const title = await deleteAnnouncement(id);
  if (title === null) return c.json({ error: 'Announcement not found.' }, 404);
  await adminAudit(c, 'ANNOUNCEMENT_REMOVE', 'notification', id, { reason, metadata: { title } });
  return c.json({ ok: true });
});

// ─── Notifications (computed from live data, not stored) ────────────────────

/**
 * Items about things that happened. Opening their section clears them for that
 * administrator until something newer arrives. The other items describe work or
 * a state that still needs handling, so they stay until it is handled.
 */
const NEWS_ITEMS = {
  support: { item: 'feedback_new', permission: 'support.read' },
  audit: { item: 'denied_24h', permission: 'audit_logs.read' },
  verifications: { item: 'high_risk_24h', permission: 'verifications.read' },
} as const satisfies Record<string, { item: string; permission: Permission }>;

admin.post('/notifications/seen', async (c) => {
  const me = c.get('caller')!;
  const tab = String((await readBody(c)).tab);
  const news = Object.hasOwn(NEWS_ITEMS, tab) ? NEWS_ITEMS[tab as keyof typeof NEWS_ITEMS] : null;
  if (!news) return c.json({ error: 'Nothing to mark as opened there.' }, 400);
  if (!hasPermission(me.adminRole, news.permission)) return c.json({ error: 'You do not have permission to do this.', permission: news.permission }, 403);
  await db()`INSERT INTO admin_attention_seen (user_id, item) VALUES (${me.uid}, ${news.item})
    ON CONFLICT (user_id, item) DO UPDATE SET seen_at = now()`;
  return c.json({ ok: true });
});

admin.get('/notifications', async (c) => {
  const me = c.get('caller')!;
  const sql = db();
  const seenRows = await sql`SELECT item, seen_at::text AS seen_at FROM admin_attention_seen WHERE user_id = ${me.uid}`;
  const seen = (item: string) => (seenRows.find((r) => r.item === item)?.seen_at as string | undefined) ?? '-infinity';
  const items: { id: string; tone: 'info' | 'warning' | 'danger'; title: string; detail: string; tab: string }[] = [];
  if (hasPermission(me.adminRole, 'organisations.read')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM organizations WHERE verification_status IN ('pending', 'info_requested')`;
    if (r.n) items.push({ id: 'orgs_pending', tone: 'warning', title: `${r.n} organisation${r.n === 1 ? '' : 's'} awaiting review`, detail: 'Issuer records cannot confirm documents until approved.', tab: 'organisations' });
  }
  if (hasPermission(me.adminRole, 'organisations.approve')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM organizations WHERE logo_waiting_id IS NOT NULL AND verification_status = 'verified'`;
    if (r.n) items.push({ id: 'org_logos', tone: 'info', title: `${r.n} logo${r.n === 1 ? '' : 's'} to review`, detail: 'The public sees a logo only after approval.', tab: 'organisations' });
  }
  if (hasPermission(me.adminRole, 'org_requests.read')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM organization_applications WHERE status IN ('pending_review', 'under_review')`;
    if (r.n) items.push({ id: 'org_requests', tone: 'warning', title: `${r.n} organisation upgrade request${r.n === 1 ? '' : 's'} to review`, detail: 'People asking for a business or institution account.', tab: 'requests' });
  }
  if (hasPermission(me.adminRole, 'community.read')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM community_reports WHERE status IN ('submitted', 'escalated')`;
    if (r.n) items.push({ id: 'community_pending', tone: 'warning', title: `${r.n} community report${r.n === 1 ? '' : 's'} to review`, detail: 'Scam reports waiting for a moderator.', tab: 'community' });
  }
  if (hasPermission(me.adminRole, 'support.read')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM feedback WHERE status = 'new' AND created_at > ${seen('feedback_new')}::timestamptz`;
    if (r.n) items.push({ id: 'feedback_new', tone: 'info', title: `${r.n} new support item${r.n === 1 ? '' : 's'}`, detail: 'Bug reports and feature requests from users.', tab: 'support' });
  }
  if (hasPermission(me.adminRole, 'complaints.read')) {
    const scope = complaintScope(me.adminRole);
    const [r] = await sql`SELECT count(*)::int AS n FROM complaints WHERE status NOT IN ('resolved', 'closed') AND last_user_at > COALESCE(last_staff_at, '-infinity') AND (${scope}::text[] IS NULL OR category = ANY(${scope}::text[]))`;
    if (r.n) items.push({ id: 'complaints_waiting', tone: 'warning', title: `${r.n} complaint${r.n === 1 ? '' : 's'} waiting for support`, detail: 'New complaints and customer replies nobody has answered.', tab: 'complaints' });
  }
  if (hasPermission(me.adminRole, 'complaints.develop')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM complaint_escalations WHERE status <> 'returned'`;
    if (r.n) items.push({ id: 'complaints_escalated', tone: 'warning', title: `${r.n} complaint${r.n === 1 ? '' : 's'} escalated to you`, detail: 'Support needs a technical investigation.', tab: 'developer' });
  }
  if (hasPermission(me.adminRole, 'audit_logs.read')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM admin_audit_logs WHERE result = 'denied' AND created_at > GREATEST(now() - interval '24 hours', ${seen('denied_24h')}::timestamptz)`;
    if (r.n) items.push({ id: 'denied_24h', tone: 'danger', title: `${r.n} refused admin action${r.n === 1 ? '' : 's'} in 24 h`, detail: 'Attempts blocked by role permissions or safety rules.', tab: 'audit' });
  }
  if (hasPermission(me.adminRole, 'verifications.read')) {
    const [r] = await sql`SELECT count(*)::int AS n FROM verifications WHERE verification_status = 'HIGH RISK' AND created_at > GREATEST(now() - interval '24 hours', ${seen('high_risk_24h')}::timestamptz)`;
    if (r.n) items.push({ id: 'high_risk_24h', tone: 'danger', title: `${r.n} high-risk result${r.n === 1 ? '' : 's'} in 24 h`, detail: 'Saved verifications classified HIGH RISK.', tab: 'verifications' });
  }
  const settings = await getSettings();
  if (settings.maintenance_mode.enabled) items.push({ id: 'maintenance', tone: 'warning', title: 'Maintenance mode is on', detail: 'Analysis is paused for non-admin users.', tab: 'settings' });
  if (!settings.registrations_open) items.push({ id: 'registrations', tone: 'info', title: 'New registrations are closed', detail: 'First-time sign-ins are refused.', tab: 'settings' });
  const unconfigured = [...getProviderHealthStatus(), ...(await platformProviderStatus())].filter((p) => !p.configured);
  if (unconfigured.length) items.push({ id: 'providers', tone: 'warning', title: `${unconfigured.length} provider${unconfigured.length === 1 ? '' : 's'} not configured`, detail: unconfigured.map((p) => p.name).join(', '), tab: 'integrations' });
  return c.json({ notifications: items });
});

export type { Caller };
