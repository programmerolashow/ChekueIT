/**
 * ChekueIT Browser Guard (Chrome MV3 extension, extensions/browser-guard).
 *
 * Device-code linking (the extension never sees a password):
 *   POST /api/extension/link/start      extension asks for a code          → { userCode, pollSecret, verifyUrl }
 *   POST /api/data/extension/link/approve  signed-in user enters the code on ChekueIT
 *   POST /api/extension/link/poll       extension collects its token once  → { status, token? }
 *
 * Extension token (chkx_…): authorises verification calls under /api/extension only.
 *   GET  /api/extension/me              who the token belongs to
 *   POST /api/extension/check           full link check (index.ts; metered like the check page)
 *   GET  /api/extension/blocklist       hashes of moderator-confirmed scam links/domains plus brand list,
 *                                       so protection runs locally without sending browsing history
 *
 * Linked browsers: GET/DELETE /api/data/extension/devices[/:id]
 */
import crypto from 'node:crypto';
import { Hono, type MiddlewareHandler } from 'hono';
import { db } from '../server/db.ts';
import { KNOWN_BRANDS } from '../server/identity/lookalike.ts';
import { loadVerifiedBrands } from '../server/identity/verifiedBrands.ts';
import { optionalAuth, requireUser, type DataEnv } from './dataRoutes.ts';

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
 * behave exactly as for that user on the website. Without a token: guest.
 * An invalid or revoked token is an error, so the extension can tell the user to link again.
 */
export const extensionAuth: MiddlewareHandler<ExtensionEnv> = async (c, next) => {
  const h = c.req.header('authorization');
  if (h?.startsWith('Bearer chkx_')) {
    const token = h.slice(7).trim();
    if (!/^chkx_[a-f0-9]{64}$/.test(token)) return c.json({ error: 'This browser is no longer linked. Link it again from the extension.', code: 'extension_unlinked' }, 401);
    const sql = db();
    const [d] = await sql`
      SELECT d.id, d.user_id, u.email, u.display_name, u.status
      FROM extension_devices d JOIN app_users u ON u.id = d.user_id
      WHERE d.token_hash = ${sha256(token)} AND d.revoked_at IS NULL`;
    if (!d) return c.json({ error: 'This browser is no longer linked. Link it again from the extension.', code: 'extension_unlinked' }, 401);
    if (d.status !== 'active') return c.json({ error: 'This ChekueIT account is not active.', code: 'account_suspended' }, 403);
    c.set('authUser', { uid: String(d.user_id), email: String(d.email), name: String(d.display_name), emailVerified: true });
    c.set('extDevice', { id: String(d.id), userId: String(d.user_id) });
    // Best effort; at most once a minute per device.
    sql`UPDATE extension_devices SET last_used_at = now() WHERE id = ${d.id} AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`.catch(() => {});
  }
  await next();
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
  const body = (await c.req.json().catch(() => ({}))) as { pollSecret?: unknown };
  const secret = typeof body.pollSecret === 'string' ? body.pollSecret : '';
  if (!/^[a-f0-9]{64}$/.test(secret)) return c.json({ error: 'Invalid request.' }, 400);
  const sql = db();
  const [row] = await sql`SELECT id, user_id, device_name, approved_at, claimed_at, expires_at < now() AS expired
                          FROM extension_link_codes WHERE poll_secret_hash = ${sha256(secret)}`;
  if (!row) return c.json({ status: 'expired' });
  if (row.claimed_at) return c.json({ status: 'expired' });
  if (!row.approved_at) return c.json({ status: row.expired ? 'expired' : 'pending' });
  // Claim exactly once (concurrent polls cannot both get a token).
  const claimed = await sql`UPDATE extension_link_codes SET claimed_at = now() WHERE id = ${row.id} AND claimed_at IS NULL RETURNING id`;
  if (!claimed.length) return c.json({ status: 'expired' });
  const token = `chkx_${hex(32)}`;
  const deviceId = `ext_${hex(10)}`;
  await sql`INSERT INTO extension_devices (id, user_id, device_name, token_hash) VALUES (${deviceId}, ${row.user_id}, ${row.device_name}, ${sha256(token)})`;
  const [u] = await sql`SELECT email, display_name FROM app_users WHERE id = ${row.user_id}`;
  return c.json({ status: 'approved', token, account: { email: u?.email ?? null, name: u?.display_name ?? null }, deviceId });
});

extensionPublic.get('/me', extensionAuth, (c) => {
  const u = c.get('authUser');
  const d = c.get('extDevice');
  if (!u || !d) return c.json({ linked: false });
  return c.json({ linked: true, account: { email: u.email, name: u.name }, deviceId: d.id });
});

let blocklistCache: { at: number; body: unknown } | null = null;
extensionPublic.get('/blocklist', async (c) => {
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
  c.header('Cache-Control', 'public, max-age=300');
  return c.json(blocklistCache.body);
});

// ─── Signed-in website side (/api/data/extension) ────────────────────────────
export const extensionData = new Hono<DataEnv>();
extensionData.use('*', optionalAuth, requireUser);

extensionData.post('/link/approve', async (c) => {
  const me = c.get('caller')!;
  const body = (await c.req.json().catch(() => ({}))) as { userCode?: unknown };
  const code = typeof body.userCode === 'string' ? canonicalUserCode(body.userCode) : null;
  if (!code) return c.json({ error: 'Enter the 8-character code shown in the extension.' }, 400);
  const sql = db();
  const rows = await sql`
    UPDATE extension_link_codes SET user_id = ${me.uid}, approved_at = now()
    WHERE user_code_hash = ${sha256(code)} AND approved_at IS NULL AND expires_at > now()
    RETURNING device_name`;
  if (!rows.length) return c.json({ error: 'That code is wrong or has expired. Start again from the extension.' }, 404);
  await sql`INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details)
            VALUES (${`log_${hex(8)}`}, ${me.uid}, ${me.email.slice(0, 254)}, 'EXTENSION_LINK', 'extension', ${code.slice(0, 4)}, ${`Linked ChekueIT Browser Guard on "${rows[0].device_name}"`})`.catch(() => {});
  return c.json({ ok: true, deviceName: rows[0].device_name });
});

extensionData.get('/devices', async (c) => {
  const me = c.get('caller')!;
  const rows = await db()`SELECT id, device_name, created_at, last_used_at FROM extension_devices
                          WHERE user_id = ${me.uid} AND revoked_at IS NULL ORDER BY created_at DESC`;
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
