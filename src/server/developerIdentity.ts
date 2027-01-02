/**
 * Developer identity: proves that a signed-in ChekueIT user controls a GitHub
 * or GitLab account. Neon Auth stays the only way to sign in; this never
 * creates, merges or signs in to an account.
 *
 * - Authorization code flow with PKCE. The state is random, works once, lasts ten
 *   minutes and belongs to one user, one provider and one browser.
 * - The access token reads the profile once, is then revoked, and is never stored.
 * - An account is recognised by the provider's own number, never by name or email.
 */
import crypto from 'node:crypto';
import { db } from './db.ts';
import { decryptSecret, encryptSecret } from './webhooks.ts';

export const PROVIDERS = ['github', 'gitlab'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (v: unknown): v is Provider => typeof v === 'string' && (PROVIDERS as readonly string[]).includes(v);
export const PROVIDER_NAME: Record<Provider, string> = { github: 'GitHub', gitlab: 'GitLab' };

export type IdentityStatus = 'not_started' | 'pending' | 'verified' | 'failed' | 'disconnected' | 'requires_reverification';
/** How a sign-in at the provider ended. The page shows a message for each. */
export type LinkResult = 'connected' | 'cancelled' | 'expired' | 'signed_out' | 'in_use' | 'other_account' | 'not_active' | 'provider_error';

export const STATE_MINUTES = 10;
export const MAX_STARTS_PER_HOUR = 10;
const TIMEOUT_MS = 10_000;

interface Setup {
  clientId: string;
  clientSecret: string;
  /** Where the provider lives, without a trailing slash. */
  base: string;
  authorizeUrl: string;
  tokenUrl: string;
  callbackUrl: string;
  /** GitHub needs none to read the public profile. */
  scope: string | null;
}

const env = (name: string) => process.env[name]?.trim() || undefined;

/** Null when this provider has not been set up (see docs/developer-identity.md). */
export function providerSetup(provider: Provider, origin: string): Setup | null {
  const prefix = provider.toUpperCase();
  const [clientId, clientSecret] = [env(`${prefix}_CLIENT_ID`), env(`${prefix}_CLIENT_SECRET`)];
  if (!clientId || !clientSecret) return null;
  const callbackUrl = env(`${prefix}_CALLBACK_URL`) ?? `${origin}/api/developer/oauth/${provider}/callback`;
  if (provider === 'github') {
    const base = 'https://github.com';
    return { clientId, clientSecret, base, callbackUrl, authorizeUrl: `${base}/login/oauth/authorize`, tokenUrl: `${base}/login/oauth/access_token`, scope: null };
  }
  const base = (env('GITLAB_BASE_URL') ?? 'https://gitlab.com').replace(/\/+$/, '');
  if (!/^https:\/\/[^/?#]+(\/[^?#]*)?$/.test(base)) {
    console.error('[config] GITLAB_BASE_URL must be an https address.');
    return null;
  }
  return { clientId, clientSecret, base, callbackUrl, authorizeUrl: `${base}/oauth/authorize`, tokenUrl: `${base}/oauth/token`, scope: 'read_user' };
}

const random = () => crypto.randomBytes(32).toString('base64url');
const hash = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

const logEvent = (uid: string, provider: Provider | null, type: string, detail: string | null = null) =>
  db()`INSERT INTO developer_verification_events (user_id, provider, event_type, detail) VALUES (${uid}, ${provider}, ${type}, ${detail})`;

/** Null when this person started too many times in the last hour. `browser` goes into a cookie only this browser sends back. */
export async function startLink(uid: string, provider: Provider, setup: Setup): Promise<{ url: string; browser: string } | null> {
  const sql = db();
  const [state, browser, verifier] = [random(), random(), random()];
  const [, added] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`developer-identity:${uid}`}, 0))`,
    sql`INSERT INTO developer_verification_events (user_id, provider, event_type) SELECT ${uid}, ${provider}, 'started'
        WHERE (SELECT count(*) FROM developer_verification_events WHERE user_id = ${uid} AND event_type = 'started' AND created_at > now() - interval '1 hour') < ${MAX_STARTS_PER_HOUR}
        RETURNING id`,
  ]);
  if (!added.length) return null;
  await sql.transaction([
    sql`DELETE FROM developer_oauth_states WHERE user_id = ${uid} OR expires_at < now()`,
    sql`INSERT INTO developer_oauth_states (state_hash, user_id, provider, browser_hash, code_verifier_encrypted, expires_at)
        VALUES (${hash(state)}, ${uid}, ${provider}, ${hash(browser)}, ${encryptSecret(verifier)}, now() + make_interval(mins => ${STATE_MINUTES}))`,
    // Someone verified, or told to verify again, keeps that status until this ends well.
    sql`INSERT INTO developer_verifications (user_id, status) VALUES (${uid}, 'pending')
        ON CONFLICT (user_id) DO UPDATE SET status = 'pending', updated_at = now() WHERE developer_verifications.status IN ('pending', 'failed', 'disconnected')`,
  ]);
  const url = new URL(setup.authorizeUrl);
  const params: Record<string, string> = {
    client_id: setup.clientId,
    redirect_uri: setup.callbackUrl,
    response_type: 'code',
    state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...(setup.scope ? { scope: setup.scope } : {}),
    // Someone with two GitHub accounts can choose.
    ...(provider === 'github' ? { prompt: 'select_account' } : {}),
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return { url: url.toString(), browser };
}

/** Deletes the state as it reads it, so no answer can be used twice. */
export async function takeState(provider: Provider, state: string, browser: string | undefined): Promise<{ uid: string; verifier: string } | null> {
  if (!state) return null;
  const [r] = await db()`DELETE FROM developer_oauth_states WHERE state_hash = ${hash(state)}
    RETURNING user_id, provider, browser_hash, code_verifier_encrypted, expires_at > now() AS live`;
  if (!r || r.live !== true || r.provider !== provider || !browser || r.browser_hash !== hash(browser)) return null;
  return { uid: String(r.user_id), verifier: decryptSecret(String(r.code_verifier_encrypted)) };
}

/** Signing out of ChekueIT while the provider's page is open ends the attempt. */
export async function hasLiveSession(uid: string): Promise<boolean> {
  return (await db()`SELECT 1 FROM neon_auth.session WHERE "userId"::text = ${uid} AND "expiresAt" > now() LIMIT 1`).length > 0;
}

interface Profile {
  instance: string;
  id: string;
  username: string;
  displayName: string | null;
  email: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
  active: boolean;
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
function httpsUrl(v: unknown): string | null {
  const s = text(v, 601);
  return s && s.length <= 600 && /^https:\/\//.test(s) && URL.canParse(s) ? s : null;
}

/** Only status codes and the provider's short error name are logged: never a code, a token or an answer. */
async function ask(what: string, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  // A redirect is not followed: it could carry the secret or token to another address.
  const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body || typeof body !== 'object' || body.error) {
    const name = typeof body?.error === 'string' && /^[a-z_]{1,60}$/.test(body.error) ? ` ${body.error}` : '';
    throw new Error(`${what}: HTTP ${res.status}${name}`);
  }
  return body;
}

const AGENT = { accept: 'application/json', 'user-agent': 'ChekueIT' };

/** Exchanges the code, reads the profile and gives the token back. Throws when the provider does not answer properly. */
export async function readProfile(provider: Provider, setup: Setup, code: string, verifier: string): Promise<Profile> {
  const grant = await ask('token', setup.tokenUrl, {
    method: 'POST',
    headers: { ...AGENT, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: setup.clientId, client_secret: setup.clientSecret, code, redirect_uri: setup.callbackUrl, grant_type: 'authorization_code', code_verifier: verifier }).toString(),
  });
  const token = text(grant.access_token, 4096);
  if (!token) throw new Error('token: no access token');
  try {
    const p = await ask('profile', provider === 'github' ? 'https://api.github.com/user' : `${setup.base}/api/v4/user`, { headers: { ...AGENT, authorization: `Bearer ${token}` } });
    const id = typeof p.id === 'number' && Number.isSafeInteger(p.id) && p.id > 0 ? String(p.id) : null;
    const username = text(provider === 'github' ? p.login : p.username, 255);
    if (!id || !username) throw new Error('profile: id or username missing');
    return {
      instance: new URL(setup.base).host,
      id,
      username,
      displayName: text(p.name, 255),
      // Only the address the person chose to show publicly.
      email: text(provider === 'github' ? p.email : p.public_email, 254),
      avatarUrl: httpsUrl(p.avatar_url),
      profileUrl: httpsUrl(provider === 'github' ? p.html_url : p.web_url),
      active: provider === 'github' ? p.type === undefined || p.type === 'User' : p.state === 'active',
    };
  } finally {
    await revoke(provider, setup, token);
  }
}

/** Best effort: the token is thrown away here either way. */
async function revoke(provider: Provider, setup: Setup, token: string): Promise<void> {
  const signal = AbortSignal.timeout(5000);
  try {
    const res = provider === 'github'
      ? await fetch(`https://api.github.com/applications/${encodeURIComponent(setup.clientId)}/token`, {
          method: 'DELETE', redirect: 'manual', signal,
          headers: { ...AGENT, 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${setup.clientId}:${setup.clientSecret}`).toString('base64')}` },
          body: JSON.stringify({ access_token: token }),
        })
      : await fetch(`${setup.base}/oauth/revoke`, {
          method: 'POST', redirect: 'manual', signal,
          headers: { ...AGENT, 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: setup.clientId, client_secret: setup.clientSecret, token }).toString(),
        });
    if (!res.ok) console.warn(`[developer-identity] ${provider} revoke: HTTP ${res.status}`);
  } catch (err) {
    console.warn(`[developer-identity] ${provider} revoke failed:`, (err as Error).name);
  }
}

/** Saves the proof. One GitHub or GitLab account belongs to one ChekueIT account, also when two requests race. */
export async function saveIdentity(uid: string, provider: Provider, p: Profile): Promise<'connected' | 'in_use' | 'other_account'> {
  const sql = db();
  const lock = sql`SELECT pg_advisory_xact_lock(hashtextextended(${`developer-identity:${uid}`}, 0))`;
  const mineNow = sql`EXISTS (SELECT 1 FROM developer_identities WHERE user_id = ${uid} AND provider = ${provider} AND instance = ${p.instance} AND provider_user_id = ${p.id})`;
  const [, , , owner] = await sql.transaction([
    lock,
    sql`INSERT INTO developer_identities AS i (user_id, provider, instance, provider_user_id, username, display_name, email, avatar_url, profile_url)
        SELECT ${uid}, ${provider}, ${p.instance}, ${p.id}, ${p.username}, ${p.displayName}, ${p.email}, ${p.avatarUrl}, ${p.profileUrl}
        WHERE NOT EXISTS (SELECT 1 FROM developer_identities WHERE user_id = ${uid} AND provider = ${provider} AND (instance, provider_user_id) <> (${p.instance}, ${p.id}))
        ON CONFLICT (provider, instance, provider_user_id) DO UPDATE SET username = EXCLUDED.username, display_name = EXCLUDED.display_name, email = EXCLUDED.email,
          avatar_url = EXCLUDED.avatar_url, profile_url = EXCLUDED.profile_url, verified_at = now(), updated_at = now() WHERE i.user_id = EXCLUDED.user_id`,
    sql`WITH ok AS (
          INSERT INTO developer_verifications AS v (user_id, status, primary_provider) SELECT ${uid}, 'verified', ${provider} WHERE ${mineNow}
          ON CONFLICT (user_id) DO UPDATE SET status = 'verified', primary_provider = COALESCE(v.primary_provider, EXCLUDED.primary_provider), updated_at = now() RETURNING user_id)
        INSERT INTO developer_verification_events (user_id, provider, event_type, detail) SELECT user_id, ${provider}, 'linked', ${p.username.slice(0, 100)} FROM ok`,
    sql`SELECT user_id FROM developer_identities WHERE provider = ${provider} AND instance = ${p.instance} AND provider_user_id = ${p.id}`,
  ]);
  if (owner[0]?.user_id === uid) return 'connected';
  return owner.length ? 'in_use' : 'other_account';
}

export async function recordFailure(uid: string, provider: Provider, why: LinkResult): Promise<void> {
  await Promise.all([
    logEvent(uid, provider, 'failed', why),
    db()`UPDATE developer_verifications SET status = 'failed', updated_at = now() WHERE user_id = ${uid} AND status = 'pending'`,
  ]);
}

/** False when that provider was not connected. Without any provider left, API keys stop working. */
export async function disconnect(uid: string, provider: Provider): Promise<boolean> {
  const sql = db();
  const [, gone] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`developer-identity:${uid}`}, 0))`,
    sql`DELETE FROM developer_identities WHERE user_id = ${uid} AND provider = ${provider} RETURNING id`,
    // An attempt that is still open must not bring it back.
    sql`DELETE FROM developer_oauth_states WHERE user_id = ${uid}`,
    sql`UPDATE developer_verifications v SET updated_at = now(),
          primary_provider = (SELECT provider FROM developer_identities WHERE user_id = ${uid} LIMIT 1),
          status = CASE WHEN EXISTS (SELECT 1 FROM developer_identities WHERE user_id = ${uid}) THEN v.status ELSE 'disconnected' END
        WHERE user_id = ${uid} AND status IN ('verified', 'requires_reverification')`,
  ]);
  if (!gone.length) return false;
  await logEvent(uid, provider, 'disconnected');
  return true;
}

const iso = (v: unknown) => new Date(v as string).toISOString();

/** Everything comes from the database: nothing the browser sends can change it. */
export async function identityOf(uid: string) {
  const sql = db();
  const [[v], rows] = await Promise.all([
    sql`SELECT CASE WHEN status = 'pending' AND updated_at < now() - make_interval(mins => ${STATE_MINUTES}) THEN 'failed' ELSE status END AS status, primary_provider
        FROM developer_verifications WHERE user_id = ${uid}`,
    sql`SELECT provider, instance, username, display_name, avatar_url, profile_url, verified_at FROM developer_identities WHERE user_id = ${uid} ORDER BY created_at`,
  ]);
  return {
    status: ((v?.status as string | undefined) ?? 'not_started') as IdentityStatus,
    primaryProvider: (v?.primary_provider as Provider | null | undefined) ?? null,
    connections: rows.map((r) => ({
      provider: r.provider as Provider,
      instance: r.instance as string,
      username: r.username as string,
      displayName: (r.display_name as string | null) ?? null,
      avatarUrl: (r.avatar_url as string | null) ?? null,
      profileUrl: (r.profile_url as string | null) ?? null,
      verifiedAtIso: iso(r.verified_at),
    })),
  };
}
