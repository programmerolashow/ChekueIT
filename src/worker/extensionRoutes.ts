/**
 * ChekueIT Browser Guard (Chrome MV3 extension, extensions/browser-guard).
 *
 * Device-code linking (the extension never sees a password):
 *   POST /api/extension/link/start      extension asks for a code          → { userCode, pollSecret, verifyUrl }
 *   POST /api/data/extension/link/approve  signed-in subscriber approves the code on ChekueIT → { confirm }
 *   POST /api/extension/link/poll       extension collects its token once, with that confirm secret
 * The confirm secret reaches the extension through the address of the approving tab, so only
 * the browser where the person approved can collect the token.
 *
 * Any active account can connect a browser. There are two levels, decided here on every request:
 *   basic  every account: link checks, Sentry, history and the list of confirmed scams,
 *          within the plan's own monthly, hourly and per-minute limits
 *   full   a plan that includes Browser Guard, or any administrator role (requireGuard):
 *          automatic website checks, QR codes and documents
 *
 * Extension token (chkx_…): works under /api/extension only. "Full" marks what needs requireGuard.
 *   GET    /api/extension/me              account, plan access and what is left this month
 *   DELETE /api/extension/session         disconnects this browser
 *   GET    /api/extension/blocklist       hashes of moderator-confirmed scams plus the brand list
 *   GET    /api/extension/page-rules      full: how pages and downloads are judged, in the browser
 *   GET    /api/extension/summary         full: the account's checks in the last 30 days, for the dashboard
 *   POST   /api/extension/scan            full: automatic check of one website name (no AI, not metered, daily cap)
 *   GET    /api/extension/history         the account's latest checks
 *   POST   /api/extension/history         saves a server-signed report, as the website does
 *   *      /api/extension/sentry/conversations[/:id]
 *   POST   /api/extension/check           the website's own link check (index.ts). Full for source "qr"
 *   POST   /api/extension/sentry/message  the website's own handler
 *   POST   /api/extension/document, /issuer-code   full: the website's own handlers
 *
 * Website side: GET /api/data/extension/access, GET/DELETE /api/data/extension/devices[/:id]
 */
import { DOWNLOAD_RULES } from '../server/downloadSignals.ts';
import { PAGE_RULES } from '../server/pageSignals.ts';
import crypto from 'node:crypto';
import { Hono, type MiddlewareHandler } from 'hono';
import { db } from '../server/db.ts';
import { KNOWN_BRANDS } from '../server/identity/lookalike.ts';
import { historyDaysFor } from '../server/usage.ts';
import { loadVerifiedBrands } from '../server/identity/verifiedBrands.ts';
import { guardAccess, guardUsage, scanSite, takeSiteCheck } from '../server/browserGuard.ts';
import { getSettings } from '../server/settings.ts';
import { IDLE_DAYS, MAX_BROWSERS, publicHost, type GuardAccess, type GuardAccount, type GuardSummary } from '../shared/browserGuard.ts';
import { assistantData } from './assistantRoutes.ts';
import { isAdminUser, optionalAuth, requireUser, saveVerification, type DataEnv } from './dataRoutes.ts';

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const hex = (n: number) => crypto.randomBytes(n).toString('hex');
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_TTL_MIN = 10;

function makeUserCode(): string {
  const bytes = crypto.randomBytes(8);
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}
/** Accepts "abcd efgh", "ABCD-EFGH", etc. */
export function canonicalUserCode(v: string): string | null {
  const c = v.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 8 || [...c].some((ch) => !CODE_ALPHABET.includes(ch))) return null;
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

function cleanDeviceName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 60) : '';
  return s || 'Chrome browser';
}

export type ExtensionDevice = { id: string; userId: string };
export type ExtensionEnv = DataEnv & { Variables: DataEnv['Variables'] & { extDevice?: ExtensionDevice } };

/**
 * Resolves a chkx_ token to its user and sets authUser, so metering and quota
 * behave exactly as for that user on the website. No token, or one that is
 * unknown, disconnected or long unused, is refused.
 */
export const extensionAuth: MiddlewareHandler<ExtensionEnv> = async (c, next) => {
  const h = c.req.header('authorization');
  const token = h?.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const unlinked = () => c.json({ error: 'This browser is not connected to ChekueIT. Connect it from the extension.', code: 'extension_unlinked' }, 401);
  if (!/^chkx_[a-f0-9]{64}$/.test(token)) return unlinked();
  {
    const sql = db();
    const [d] = await sql`
      SELECT d.id, d.user_id, u.email, u.display_name, u.status
      FROM extension_devices d JOIN app_users u ON u.id = d.user_id
      WHERE d.token_hash = ${sha256(token)} AND d.revoked_at IS NULL
        AND COALESCE(d.last_used_at, d.created_at) > now() - make_interval(days => ${IDLE_DAYS}::int)`;
    if (!d) return unlinked();
    if (d.status !== 'active') return c.json({ error: 'This ChekueIT account is not active.', code: 'account_suspended' }, 403);
    c.set('authUser', { uid: String(d.user_id), email: String(d.email), name: String(d.display_name), emailVerified: true });
    c.set('extDevice', { id: String(d.id), userId: String(d.user_id) });
    // Best effort; at most once a minute per device.
    sql`UPDATE extension_devices SET last_used_at = now() WHERE id = ${d.id} AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`.catch(() => {});
  }
  await next();
};

/** The extension explains why from access.reason. */
const refusal = (access: GuardAccess) => ({ error: 'This needs full Browser Guard protection, which is part of the paid plans.', code: 'subscription_required', access });

/** After extensionAuth: the account must have full protection in its plan now. The request itself is never believed. */
export const requireGuard: MiddlewareHandler<ExtensionEnv> = async (c, next) => {
  const access = await guardAccess(c.get('authUser')!.uid);
  if (!access.allowed) return c.json(refusal(access), 403);
  await next();
};
/** Link checks are for every account; reading QR codes is part of full protection. */
export const requireGuardForQr: MiddlewareHandler<ExtensionEnv> = async (c, next) => {
  const body = (await c.req.json().catch(() => null)) as { source?: unknown } | null;
  return body?.source === 'qr' ? requireGuard(c, next) : next();
};

// ─── Public extension API (/api/extension) ───────────────────────────────────
export const extensionPublic = new Hono<ExtensionEnv>();

extensionPublic.post('/link/start', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { deviceName?: unknown };
  const userCode = makeUserCode();
  const pollSecret = hex(32);
  const sql = db();
  // Housekeeping: expired codes are useless.
  await sql`DELETE FROM extension_link_codes WHERE expires_at < now() - interval '1 day'`.catch(() => {});
  await sql`
    INSERT INTO extension_link_codes (id, user_code_hash, poll_secret_hash, device_name, expires_at)
    VALUES (${`elc_${hex(10)}`}, ${sha256(userCode)}, ${sha256(pollSecret)}, ${cleanDeviceName(body.deviceName)}, now() + ${`${CODE_TTL_MIN} minutes`}::interval)`;
  const origin = new URL(c.req.url).origin;
  return c.json({
    userCode,
    pollSecret,
    expiresInSec: CODE_TTL_MIN * 60,
    verifyUrl: `${origin}/#/extension?code=${encodeURIComponent(userCode)}`,
  });
});

extensionPublic.post('/link/poll', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { pollSecret?: unknown; confirm?: unknown };
  const secret = typeof body.pollSecret === 'string' ? body.pollSecret : '';
  const confirm = typeof body.confirm === 'string' && /^[a-f0-9]{64}$/.test(body.confirm) ? body.confirm : null;
  if (!/^[a-f0-9]{64}$/.test(secret)) return c.json({ error: 'Invalid request.' }, 400);
  const sql = db();
  const [row] = await sql`SELECT id, user_id, device_name, approved_at, claimed_at, confirm_hash, expires_at < now() AS expired
                          FROM extension_link_codes WHERE poll_secret_hash = ${sha256(secret)}`;
  if (!row) return c.json({ status: 'expired' });
  if (row.claimed_at || row.expired) return c.json({ status: 'expired' });
  if (!row.approved_at) return c.json({ status: 'pending' });
  // Approved, but this browser has not shown it is the one where that happened.
  if (!confirm || sha256(confirm) !== row.confirm_hash) return c.json({ status: 'pending' });
  // Claim exactly once (concurrent polls cannot both get a token).
  const claimed = await sql`UPDATE extension_link_codes SET claimed_at = now() WHERE id = ${row.id} AND claimed_at IS NULL RETURNING id`;
  if (!claimed.length) return c.json({ status: 'expired' });
  const token = `chkx_${hex(32)}`;
  const deviceId = `ext_${hex(10)}`;
  await sql`INSERT INTO extension_devices (id, user_id, device_name, token_hash) VALUES (${deviceId}, ${row.user_id}, ${row.device_name}, ${sha256(token)})`;
  const [u] = await sql`SELECT email, display_name FROM app_users WHERE id = ${row.user_id}`;
  return c.json({ status: 'approved', token, account: { email: u?.email ?? null, name: u?.display_name ?? null }, deviceId });
});

extensionPublic.get('/me', extensionAuth, async (c) => {
  const u = c.get('authUser')!;
  const access = await guardAccess(u.uid);
  const usage = await guardUsage(u.uid, await isAdminUser(u.uid));
  return c.json({ account: { email: u.email, name: u.name ?? u.email }, deviceId: c.get('extDevice')!.id, access, usage } satisfies GuardAccount);
});

extensionPublic.delete('/session', extensionAuth, async (c) => {
  const d = c.get('extDevice')!;
  const u = c.get('authUser')!;
  const sql = db();
  await sql`UPDATE extension_devices SET revoked_at = now() WHERE id = ${d.id} AND revoked_at IS NULL`;
  await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details)
            VALUES (${`log_${hex(8)}`}, ${u.uid}, ${u.email.slice(0, 254)}, 'EXTENSION_UNLINK', 'extension', ${d.id}, 'Disconnected from the extension')`.catch(() => {});
  return c.json({ ok: true });
});

extensionPublic.post('/scan', extensionAuth, requireGuard, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { host?: unknown };
  // A site name only: a full address could hold private details.
  const raw = typeof body.host === 'string' ? body.host.trim() : '';
  const host = raw && !/[/?#@\s]/.test(raw) ? publicHost(raw) : null;
  if (!host) return c.json({ error: 'A public website name is required.' }, 400);
  if ((await getSettings()).maintenance_mode.enabled) return c.json({ error: 'ChekueIT is under maintenance.', code: 'maintenance' }, 503);
  if (!(await takeSiteCheck(c.get('authUser')!.uid))) return c.json({ error: "Today's automatic website checks are used up. Protection from confirmed scams keeps working.", code: 'site_checks_used' }, 429);
  try {
    return c.json({ scan: await scanSite(host) });
  } catch (err) {
    console.error('[guard] site check failed:', err);
    return c.json({ error: 'This website could not be checked just now.' }, 500);
  }
});

extensionPublic.get('/history', extensionAuth, async (c) => {
  const uid = c.get('authUser')!.uid;
  const days = await historyDaysFor(uid);
  const rows = await db()`
    SELECT id, reference_id, type, subject_title, risk_score, risk_classification, verification_status, created_at FROM verifications
    WHERE owner_id = ${uid} AND (${days}::int IS NULL OR created_at > now() - make_interval(days => ${days}::int))
    ORDER BY created_at DESC LIMIT 40`;
  return c.json({
    history: rows.map((r) => ({
      id: r.id, referenceId: r.reference_id, type: r.type, title: r.subject_title, score: Number(r.risk_score),
      classification: r.risk_classification, status: r.verification_status, atIso: new Date(r.created_at as string).toISOString(),
    })),
  });
});
extensionPublic.post('/history', extensionAuth, requireUser, saveVerification);

extensionPublic.use('/sentry/conversations', extensionAuth);
extensionPublic.use('/sentry/conversations/*', extensionAuth);
extensionPublic.route('/sentry', assistantData);

let blocklistCache: { at: number; body: unknown } | null = null;
/** How to read a page for warning signs. The reading happens in the browser, so this is where the plan is checked. */
extensionPublic.get('/page-rules', extensionAuth, requireGuard, (c) => c.json({ rules: PAGE_RULES, downloads: DOWNLOAD_RULES }));

/** Counts for the dashboard. Titles and results stay in the history. */
extensionPublic.get('/summary', extensionAuth, requireGuard, async (c) => {
  const uid = c.get('authUser')!.uid;
  const days = Math.min(30, (await historyDaysFor(uid)) ?? 30);
  const rows = await db()`
    SELECT type, risk_classification AS risk, verification_status IN ('UNVERIFIED', 'ANALYSIS FAILED') AS unsure, count(*)::int AS n
    FROM verifications WHERE owner_id = ${uid} AND created_at > now() - make_interval(days => ${days}::int) GROUP BY 1, 2, 3`;
  const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((t, r) => t + Number(r.n), 0);
  return c.json({ summary: {
    days, total: sum(() => true), unsure: sum((r) => r.unsure === true),
    risky: sum((r) => !r.unsure && /^(High|Critical) Risk$/.test(String(r.risk))),
    byType: Object.fromEntries(['url', 'qr', 'document'].map((x) => [x, sum((r) => r.type === x)])),
  } satisfies GuardSummary });
});

extensionPublic.get('/blocklist', extensionAuth, async (c) => {
  if (!blocklistCache || Date.now() - blocklistCache.at > 5 * 60_000) {
    const rows = await db()`
      SELECT kind, value_hash FROM community_indicators
      WHERE status = 'confirmed' AND kind IN ('url', 'domain') ORDER BY reviewed_at DESC NULLS LAST LIMIT 50000`;
    const verified = await loadVerifiedBrands().catch(() => []);
    blocklistCache = {
      at: Date.now(),
      body: {
        version: new Date().toISOString(),
        // sha256("<kind>:<normalised value>"), same normalisation as community reports.
        hashes: rows.map((r) => String(r.value_hash)),
        // Brands for local look-alike warnings (warnings only, never a block).
        brands: [...verified, ...KNOWN_BRANDS],
      },
    };
  }
  return c.json(blocklistCache.body);
});

// ─── Signed-in website side (/api/data/extension) ────────────────────────────
export const extensionData = new Hono<DataEnv>();
extensionData.use('*', optionalAuth, requireUser);

extensionData.get('/access', async (c) => c.json({ access: await guardAccess(c.get('caller')!.uid) }));

extensionData.post('/link/approve', async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as { userCode?: unknown };
  const code = typeof body.userCode === 'string' ? canonicalUserCode(body.userCode) : null;
  if (!code) return c.json({ error: 'Enter the 8-character code shown in the extension.' }, 400);
  const sql = db();
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM extension_devices WHERE user_id = ${me.uid} AND revoked_at IS NULL
    AND COALESCE(last_used_at, created_at) > now() - make_interval(days => ${IDLE_DAYS}::int)`;
  if (Number(n) >= MAX_BROWSERS) return c.json({ error: `You can connect up to ${MAX_BROWSERS} browsers. Disconnect one below first.` }, 409);
  const confirm = hex(32);
  const rows = await sql`
    UPDATE extension_link_codes SET user_id = ${me.uid}, approved_at = now(), confirm_hash = ${sha256(confirm)}
    WHERE user_code_hash = ${sha256(code)} AND approved_at IS NULL AND expires_at > now()
    RETURNING device_name`;
  if (!rows.length) return c.json({ error: 'That code is wrong or has expired. Start again from the extension.' }, 404);
  await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details)
            VALUES (${`log_${hex(8)}`}, ${me.uid}, ${me.email.slice(0, 254)}, 'EXTENSION_LINK', 'extension', ${code.slice(0, 4)}, ${`Linked ChekueIT Browser Guard on "${rows[0].device_name}"`})`.catch(() => {});
  return c.json({ ok: true, deviceName: rows[0].device_name, confirm });
});

extensionData.get('/devices', async (c) => {
  const me = c.get('caller')!;
  const rows = await db()`SELECT id, device_name, created_at, last_used_at FROM extension_devices
                          WHERE user_id = ${me.uid} AND revoked_at IS NULL
                            AND COALESCE(last_used_at, created_at) > now() - make_interval(days => ${IDLE_DAYS}::int) ORDER BY created_at DESC`;
  return c.json({
    devices: rows.map((r) => ({
      id: r.id,
      name: r.device_name,
      linkedAtIso: new Date(r.created_at as string).toISOString(),
      lastUsedAtIso: r.last_used_at ? new Date(r.last_used_at as string).toISOString() : null,
    })),
  });
});

extensionData.delete('/devices/:id', async (c) => {
  const me = c.get('caller')!;
  const id = c.req.param('id');
  if (!/^ext_[a-f0-9]{20}$/.test(id)) return c.json({ error: 'Not found.' }, 404);
  const sql = db();
  const rows = await sql`UPDATE extension_devices SET revoked_at = now() WHERE id = ${id} AND user_id = ${me.uid} AND revoked_at IS NULL RETURNING device_name`;
  if (!rows.length) return c.json({ error: 'Not found.' }, 404);
  await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details)
            VALUES (${`log_${hex(8)}`}, ${me.uid}, ${me.email.slice(0, 254)}, 'EXTENSION_UNLINK', 'extension', ${id}, ${`Unlinked "${rows[0].device_name}"`})`.catch(() => {});
  return c.json({ ok: true });
});
