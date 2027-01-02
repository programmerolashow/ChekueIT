/**
 * GitHub / GitLab developer identity (see src/server/developerIdentity.ts).
 * /api/data/developer/identity/* needs the Neon Auth token like every data
 * route. The callback is a page visit from the provider, which carries no token:
 * there the state, a cookie of the same browser and a live sign-in stand in for it.
 */
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { publicOrigin } from '../server/config.ts';
import { disconnect, hasLiveSession, identityOf, isProvider, PROVIDER_NAME, PROVIDERS, providerSetup, readProfile, recordFailure, saveIdentity, startLink, STATE_MINUTES, takeState, type LinkResult } from '../server/developerIdentity.ts';
import { audit, loadAccess, optionalAuth, requireUser, type Caller, type DataEnv } from './dataRoutes.ts';
import { db } from '../server/db.ts';

export const developerIdentityData = new Hono<DataEnv>();
developerIdentityData.use('*', optionalAuth, requireUser);

const COOKIE = 'chekueit_dev_link';
const cookieOptions = (c: Context) => ({ path: '/api/developer/oauth', httpOnly: true, sameSite: 'Lax' as const, secure: new URL(c.req.url).protocol === 'https:' });
const readBody = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

async function view(c: Context<DataEnv>) {
  const me = c.get('caller')!;
  const origin = publicOrigin(c.req.url);
  return {
    ...(await identityOf(me.uid)),
    /** What the server will allow: also true for account types that need no GitHub or GitLab. */
    allowed: me.developerVerified,
    available: PROVIDERS.filter((p) => providerSetup(p, origin) !== null),
  };
}

// Reading and disconnecting stay open after developer tools are turned off: it is the person's own data.
developerIdentityData.get('/', async (c) => c.json(await view(c)));

// Open to every signed-in account: choosing Developer, at sign-up or later, starts here. Connecting turns nothing on by itself.
developerIdentityData.post('/connect', async (c) => {
  const me = c.get('caller')!;
  const { provider } = await readBody(c);
  if (!isProvider(provider)) return c.json({ error: 'Choose GitHub or GitLab.' }, 400);
  const setup = providerSetup(provider, publicOrigin(c.req.url));
  if (!setup) return c.json({ error: `Connecting ${PROVIDER_NAME[provider]} is not available yet.`, code: 'provider_not_configured' }, 503);
  const started = await startLink(me.uid, provider, setup);
  if (!started) return c.json({ error: 'You tried this many times. Wait an hour and try again.', code: 'too_many_attempts' }, 429);
  setCookie(c, COOKIE, started.browser, { ...cookieOptions(c), maxAge: STATE_MINUTES * 60 });
  return c.json({ url: started.url });
});

developerIdentityData.post('/disconnect', async (c) => {
  const me = c.get('caller')!;
  const { provider, confirm } = await readBody(c);
  if (!isProvider(provider)) return c.json({ error: 'Choose GitHub or GitLab.' }, 400);
  if (confirm !== true) return c.json({ error: 'Confirm that you want to disconnect this account.', code: 'confirmation_required' }, 400);
  if (!(await disconnect(me.uid, provider))) return c.json({ error: 'This account is not connected.' }, 404);
  await audit(me, 'DEVELOPER_IDENTITY_DISCONNECTED', 'userProfile', me.uid, `Disconnected ${PROVIDER_NAME[provider]}.`);
  const { developerVerified, identity } = await loadAccess(me.uid);
  c.set('caller', { ...me, developerVerified, identity });
  return c.json(await view(c));
});

export const developerOauth = new Hono<DataEnv>();

developerOauth.get('/:provider/callback', async (c) => {
  const provider = c.req.param('provider');
  const origin = publicOrigin(c.req.url);
  const browser = getCookie(c, COOKIE);
  deleteCookie(c, COOKIE, cookieOptions(c));
  // Always the same page of our own site: nothing in the address decides where to go.
  const back = (result: LinkResult) => c.redirect(`${origin}/#/integrations/identity/${result}`, 302);
  c.header('Referrer-Policy', 'no-referrer'); // the address holds the code
  if (!isProvider(provider)) return back('expired');

  let uid: string | null = null;
  const fail = async (why: LinkResult) => {
    if (uid) await recordFailure(uid, provider, why).catch((err) => console.error('[developer-identity] could not record a failure:', (err as Error).message));
    return back(why);
  };
  try {
    const started = await takeState(provider, c.req.query('state') ?? '', browser);
    if (!started) return back('expired');
    uid = started.uid;
    const [access, signedIn] = await Promise.all([loadAccess(uid), hasLiveSession(uid)]);
    if (!signedIn || access.suspended || access.deleted) return fail('signed_out');
    if (c.req.query('error')) return fail(c.req.query('error') === 'access_denied' ? 'cancelled' : 'provider_error');
    const code = c.req.query('code');
    const setup = providerSetup(provider, origin);
    if (!code || code.length > 1000 || !setup) return fail('provider_error');
    const profile = await readProfile(provider, setup, code, started.verifier);
    if (!profile.active) return fail('not_active');
    const result = await saveIdentity(uid, provider, profile);
    if (result !== 'connected') return fail(result);
    const [who] = await db()`SELECT email, display_name FROM app_users WHERE id = ${uid}`;
    const me = { uid, email: String(who!.email), name: String(who!.display_name) } as Caller;
    await audit(me, 'DEVELOPER_IDENTITY_VERIFIED', 'userProfile', uid, `Verified ${PROVIDER_NAME[provider]} account ${profile.username} (${profile.instance}, id ${profile.id}).`);
    return back('connected');
  } catch (err) {
    console.error(`[developer-identity] ${provider} callback failed:`, (err as Error).message);
    return fail('provider_error');
  }
});
