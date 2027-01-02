/**
 * GitHub / GitLab developer identity through the real routes, with throwaway
 * accounts and invented answers from both providers (npm run test:developer-identity).
 * No real provider is ever called. Uses the database in .env.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, tidy, user, users, type User } from './lib/worker-harness.mts';

Object.assign(process.env, { GITHUB_CLIENT_ID: 'gh-id', GITHUB_CLIENT_SECRET: 'gh-secret-value', GITLAB_CLIENT_ID: 'gl-id', GITLAB_CLIENT_SECRET: 'gl-secret-value', GITLAB_BASE_URL: 'https://gitlab.example.com/' });
for (const k of ['GITHUB_CALLBACK_URL', 'GITLAB_CALLBACK_URL']) delete process.env[k];

type Provider = 'github' | 'gitlab';
type Sent = { url: string; method: string; body: string; auth: string | null };
const TOKEN = 'provider-token-must-never-leak';
const sent: Sent[] = [];
/** One number per run, so two runs at once never share an account. */
const number = crypto.randomInt(10 ** 9, 10 ** 12);
const gh = (n: number, over: object = {}) => ({ id: number + n, login: `dev-${n}`, name: 'Ada', email: null, avatar_url: 'https://avatars.githubusercontent.com/u/1', html_url: `https://github.com/dev-${n}`, type: 'User', ...over });
const gl = (n: number, over: object = {}) => ({ id: number + n, username: `lab-${n}`, name: 'Ada', email: 'private@example.com', public_email: 'public@example.com', avatar_url: 'https://gitlab.example.com/a.png', web_url: `https://gitlab.example.com/lab-${n}`, state: 'active', ...over });
let profile: object = {};
let token: () => Response | Promise<Response> = () => Response.json({ access_token: TOKEN });
const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!/^https:\/\/(github\.com|api\.github\.com|gitlab\.)/.test(url)) return real(input, init);
  sent.push({ url, method: init?.method ?? 'GET', body: String(init?.body ?? ''), auth: new Headers(init?.headers).get('authorization') });
  if (/access_token$|oauth\/token$/.test(url)) return token();
  if (/\/user$/.test(url)) return Response.json(profile);
  return new Response(init?.method === 'DELETE' ? null : '{}', { status: init?.method === 'DELETE' ? 204 : 200 });
}) as typeof fetch;

const logged: string[] = [];
for (const k of ['log', 'warn', 'error'] as const) {
  const say = console[k].bind(console);
  console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); say(...a); };
}

const [ann, bob, cat, org, boss, plain, slow, neu, lab, old, clerk] = (await Promise.all(['ann', 'bob', 'cat', 'org', 'boss', 'plain', 'slow', 'neu', 'lab', 'old', 'clerk'].map(user))) as User[] as [User, User, User, User, User, User, User, User, User, User, User];
await sql`DELETE FROM developer_verifications WHERE user_id = ANY(${users})`;
await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ANY(${[ann.id, bob.id, cat.id, slow.id, old.id, clerk.id]})`;
// Two people who just signed in with Google for the first time.
await sql`UPDATE app_users SET onboarding_completed_at = NULL WHERE id = ANY(${[neu.id, lab.id]})`;
await sql`UPDATE app_users SET account_type = 'business', role = 'business', developer_enabled = true WHERE id = ${org.id}`;
await Promise.all([makeAdmin(boss, 'SUPER_ADMIN'), makeAdmin(clerk, 'ADMIN')]);
const signIn = async (u: User) => {
  await sql`INSERT INTO neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${u.id}, 'Test', ${`${u.id}@example.com`}, true, now(), now()) ON CONFLICT DO NOTHING`;
  await sql`INSERT INTO neon_auth.session (id, token, "userId", "expiresAt", "createdAt", "updatedAt") VALUES (${crypto.randomUUID()}, ${crypto.randomUUID()}, ${u.id}, now() + interval '1 hour', now(), now())`;
};
await Promise.all([ann, bob, cat, neu, lab, old, clerk, plain].map(signIn));

const ID = '/api/data/developer/identity';
const view = async (u: User) => (await call(u, 'GET', ID)).json;
const newKey = (u: User) => call(u, 'POST', '/api/data/api-keys', { name: 'Shop', environment: 'test', scopes: ['usage:read'] });
const usage = async (secret: string) => { const r = await fetchRaw(null, 'GET', '/api/v1/usage', undefined, { authorization: `Bearer ${secret}` }); return { status: r.status, code: ((await r.json()) as any).error?.code }; };
async function start(u: User, provider: Provider) {
  const r = await fetchRaw(u, 'POST', `${ID}/connect`, { provider });
  const json = (await r.json()) as { url: string };
  assert.equal(r.status, 200, JSON.stringify(json));
  const header = r.headers.get('set-cookie')!;
  return { url: new URL(json.url), header, cookie: header.split(';')[0]! };
}
/** The browser coming back. Returns the last part of the page it is sent to. */
async function back(provider: string, query: Record<string, string>, cookie = '') {
  const r = await fetchRaw(null, 'GET', `/api/developer/oauth/${provider}/callback?${new URLSearchParams(query)}`, undefined, { cookie });
  assert.equal(r.status, 302);
  const to = r.headers.get('location')!;
  assert.match(to, /^https?:\/\/[^/]+\/#\/integrations\/identity\/[a-z_]+$/);
  return to.split('/').pop()!;
}
async function link(u: User, provider: Provider, p: object) {
  profile = p;
  const s = await start(u, provider);
  return back(provider, { code: 'the-code', state: s.url.searchParams.get('state')! }, s.cookie);
}

let secret = '';
try {
  await t('nobody signed out; no keys or webhooks before verifying, whatever the browser says', async () => {
    assert.equal((await call(null, 'GET', ID)).status, 401);
    assert.equal((await call(null, 'POST', `${ID}/connect`, { provider: 'github' })).status, 401);
    const v = await view(ann);
    assert.deepEqual([v.status, v.allowed, v.connections, v.available], ['not_started', false, [], ['github', 'gitlab']]);
    const tries: Array<[string, string, object?]> = [
      ['POST', '/api/data/api-keys', { name: 'Shop', verified: true, developerVerified: true }], ['POST', '/api/data/api-keys/key_x/rotate'],
      ['POST', '/api/data/developer/webhooks', { url: 'https://example.com', events: ['verification.completed'] }], ['POST', '/api/data/developer/webhooks/whk_x/enable'],
      ['POST', '/api/data/developer/webhooks/whk_x/test'], ['PATCH', '/api/data/developer/webhooks/whk_x', {}], ['POST', '/api/data/developer/webhooks/whk_x/roll-secret'], ['POST', '/api/data/developer/deliveries/evt_x/retry'],
    ];
    for (const [m, p, b] of tries) {
      const r = await call(ann, m, p, b);
      assert.deepEqual([r.status, r.json.code], [403, 'developer_identity_required'], `${m} ${p}`);
    }
    // The pages themselves, opened by address or asked directly.
    for (const p of ['/api-keys', '/developer/overview', '/developer/checklist', '/developer/analytics', '/developer/requests', '/developer/verifications', '/developer/webhooks', '/developer/webhooks/whk_x', '/developer/deliveries/evt_x', '/developer/alerts']) {
      const r = await call(ann, 'GET', `/api/data${p}`);
      assert.deepEqual([r.status, r.json.code], [403, 'developer_identity_required'], p);
    }
    assert.equal((await fetchRaw(null, 'GET', '/api/v1/openapi.json')).status, 200); // the public description stays public
    assert.equal((await call(ann, 'POST', '/api/data/me/sync')).json.profile.developerVerified, false);
  });
  await t('personal accounts go on as before; organisations and platform admins need no GitHub', async () => {
    assert.equal((await call(plain, 'GET', '/api/data/verifications')).status, 200);
    assert.equal((await call(plain, 'POST', '/api/data/me/sync')).status, 200);
    assert.deepEqual([(await view(org)).allowed, (await view(boss)).allowed], [true, true]);
    // Allowed is not the same as connected: Get started must not tick it.
    assert.equal((await call(boss, 'GET', '/api/data/developer/checklist')).json.steps.identity, false);
    assert.notEqual((await newKey(org)).json.code, 'developer_identity_required');
  });
  const person = { firstName: 'Ada', lastName: 'Obi', displayName: 'Ada O', country: 'NG', region: 'Lagos', phone: '+234 803 000 0000' };
  const developer = { developerType: 'independent', primaryRole: 'backend', primaryTechnology: 'python', intents: ['backend'], expectedUsage: 'testing' };
  const setUp = (u: User, b: object) => call(u, 'POST', '/api/data/me/onboarding', { person, ...b });
  for (const [who, provider, answer] of [[neu, 'github', gh(60)], [lab, 'gitlab', gl(61)]] as const) {
    await t(`new user: Google, Developer, ${provider}, the questions, then the dashboard`, async () => {
      const refused = await setUp(who, { accountType: 'developer', developer });
      assert.deepEqual([refused.status, refused.json.code, refused.json.field], [403, 'developer_identity_required', 'accountType']);
      const [row] = await sql`SELECT account_type, onboarding_completed_at, developer_enabled FROM app_users WHERE id = ${who.id}`;
      assert.deepEqual([row!.account_type, row!.onboarding_completed_at, row!.developer_enabled], [null, null, false], 'a refused choice saves nothing');
      assert.equal(await link(who, provider, answer), 'connected');
      // Verified, questions still open: back to the setup, no dashboard yet.
      const p = (await call(who, 'POST', '/api/data/me/sync')).json.profile;
      assert.deepEqual([p.onboarding.required, p.onboarding.suggestedType, p.developerIdentity], [true, 'developer', { verified: true, providers: [provider] }]);
      assert.equal((await call(who, 'GET', '/api/data/developer/overview')).json.code, 'onboarding_required');
      const done = await setUp(who, { accountType: 'developer', developer });
      assert.deepEqual([done.status, done.json.profile?.accountType, done.json.profile?.developerVerified], [200, 'developer', true]);
      assert.equal((await call(who, 'GET', '/api/data/developer/overview')).status, 200);
    });
  }
  await t('personal and organisation sign-up: no GitHub asked; choosing Developer later does ask', async () => {
    await sql`UPDATE app_users SET onboarding_completed_at = NULL WHERE id = ${plain.id}`;
    assert.deepEqual([(await setUp(plain, { accountType: 'personal' })).status, (await setUp(plain, { accountType: 'business', organization: {}, representative: {} })).json.code], [200, 'invalid_onboarding']);
    assert.equal((await call(plain, 'POST', '/api/data/me/sync')).json.profile.onboarding.required, false);
    assert.equal((await setUp(plain, { accountType: 'developer', developer })).json.code, 'developer_identity_required');
  });
  await t('existing developer: refused, connects, and finds everything as it was', async () => {
    await sql`INSERT INTO developer_profiles (user_id, developer_type, primary_role, primary_technology, intents, expected_usage) VALUES (${old.id}, 'independent', 'backend', 'python', ARRAY['backend'], 'testing')`;
    await sql`INSERT INTO developer_verifications (user_id, status) VALUES (${old.id}, 'verified')`;
    const key = (await newKey(old)).json.rawSecret as string;
    await sql`DELETE FROM developer_verifications WHERE user_id = ${old.id}`;
    const [plan] = await sql`SELECT id FROM api_plans WHERE id = 'developer_plus'`;
    await sql`INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end) VALUES (${`sub_${crypto.randomBytes(12).toString('hex')}`}, ${old.id}, ${plan!.id}, 'monthly', 'active', now(), now() + interval '20 days')`;
    const state = async () => JSON.stringify(await Promise.all([
      sql`SELECT * FROM developer_profiles WHERE user_id = ${old.id}`, sql`SELECT id, status, scopes, key_prefix FROM api_keys WHERE owner_id = ${old.id}`,
      sql`SELECT account_type, developer_enabled, onboarding_completed_at, country, phone, retention_days FROM app_users WHERE id = ${old.id}`, sql`SELECT * FROM subscriptions WHERE user_id = ${old.id}`]));
    const before = await state();
    assert.deepEqual([(await call(old, 'GET', '/api/data/developer/overview')).status, (await usage(key)).code], [403, 'DEVELOPER_NOT_VERIFIED']);
    const s = await start(old, 'gitlab');
    assert.equal(await back('gitlab', { error: 'access_denied', state: s.url.searchParams.get('state')! }, s.cookie), 'cancelled');
    assert.equal((await call(old, 'GET', '/api/data/developer/overview')).status, 403, 'a failed try opens nothing');
    assert.equal(await link(old, 'gitlab', gl(52)), 'connected');
    assert.deepEqual([(await call(old, 'GET', '/api/data/developer/overview')).status, (await usage(key)).status], [200, 200]);
    assert.equal(await state(), before);
    assert.equal(Number((await sql`SELECT count(*) AS n FROM app_users WHERE email = (SELECT email FROM app_users WHERE id = ${old.id})`)[0]!.n), 1);
  });
  await t('staff with a Developer account verify too', async () => {
    assert.deepEqual([(await view(clerk)).allowed, (await call(clerk, 'GET', '/api/data/developer/overview')).status], [false, 403]);
    assert.equal(await link(clerk, 'github', gh(53)), 'connected');
    assert.equal((await call(clerk, 'GET', '/api/data/developer/overview')).status, 200);
  });
  await t('GitHub: PKCE, state, no scope; verified, then keys work', async () => {
    sent.length = 0;
    profile = gh(1);
    const s = await start(ann, 'github');
    const q = s.url.searchParams;
    assert.equal(s.url.origin + s.url.pathname, 'https://github.com/login/oauth/authorize');
    assert.deepEqual([q.get('client_id'), q.get('code_challenge_method'), q.get('scope'), q.get('response_type')], ['gh-id', 'S256', null, 'code']);
    assert.match(q.get('redirect_uri')!, /\/api\/developer\/oauth\/github\/callback$/);
    assert.ok(q.get('state')!.length >= 43 && !s.url.href.includes('secret'));
    assert.match(s.header, /HttpOnly/);
    assert.match(s.header, /SameSite=Lax/);
    assert.equal((await view(ann)).status, 'pending');
    const [row] = await sql`SELECT * FROM developer_oauth_states WHERE user_id = ${ann.id}`;
    assert.ok(!JSON.stringify(row).includes(q.get('state')!), 'only a hash of the state is stored');
    assert.equal(await back('github', { code: 'the-code', state: q.get('state')! }, s.cookie), 'connected');
    const form = new URLSearchParams(sent[0]!.body);
    assert.equal(crypto.createHash('sha256').update(form.get('code_verifier')!).digest('base64url'), q.get('code_challenge'));
    assert.equal(sent[1]!.auth, `Bearer ${TOKEN}`);
    assert.deepEqual([sent[2]!.method, sent[2]!.url], ['DELETE', 'https://api.github.com/applications/gh-id/token']); // given back
    const v = await view(ann);
    assert.deepEqual([v.status, v.allowed, v.primaryProvider, v.connections[0].username, v.connections[0].profileUrl], ['verified', true, 'github', 'dev-1', 'https://github.com/dev-1']);
    const made = await newKey(ann);
    assert.equal(made.status, 200);
    secret = made.json.rawSecret;
    assert.equal((await usage(secret)).status, 200);
    // The same answer a second time.
    assert.equal(await back('github', { code: 'the-code', state: q.get('state')! }, s.cookie), 'expired');
  });
  await t('GitLab as a second account: own server, read_user only, public email only', async () => {
    sent.length = 0;
    profile = gl(1);
    const s = await start(ann, 'gitlab');
    assert.equal(s.url.origin + s.url.pathname, 'https://gitlab.example.com/oauth/authorize');
    assert.equal(s.url.searchParams.get('scope'), 'read_user');
    assert.equal(await back('gitlab', { code: 'c', state: s.url.searchParams.get('state')! }, s.cookie), 'connected');
    assert.deepEqual(sent.map((x) => x.url), ['https://gitlab.example.com/oauth/token', 'https://gitlab.example.com/api/v4/user', 'https://gitlab.example.com/oauth/revoke']);
    const [row] = await sql`SELECT instance, email FROM developer_identities WHERE user_id = ${ann.id} AND provider = 'gitlab'`;
    assert.deepEqual(row, { instance: 'gitlab.example.com', email: 'public@example.com' });
    assert.deepEqual((await view(ann)).connections.length, 2);
  });
  await t('a wrong, old, foreign or other-provider state connects nothing', async () => {
    profile = gh(2);
    const state = (s: { url: URL }) => s.url.searchParams.get('state')!;
    const a = await start(bob, 'github');
    assert.equal(await back('github', { code: 'c', state: 'made-up' }, a.cookie), 'expired');
    assert.equal(await back('github', { code: 'c', state: state(a) }), 'expired'); // someone else's browser
    assert.equal(await back('github', { code: 'c', state: state(a) }, a.cookie), 'expired'); // and now it is used up
    const b = await start(bob, 'github');
    assert.equal(await back('gitlab', { code: 'c', state: state(b) }, b.cookie), 'expired');
    const c = await start(bob, 'github');
    await sql`UPDATE developer_oauth_states SET expires_at = now() - interval '1 second' WHERE user_id = ${bob.id}`;
    assert.equal(await back('github', { code: 'c', state: state(c) }, c.cookie), 'expired');
    assert.equal(await back('bitbucket', { code: 'c', state: 'x' }), 'expired');
    assert.equal((await view(bob)).connections.length, 0);
  });
  await t('cancelled, failed, incomplete and blocked answers: not verified, and a clear reason', async () => {
    const s = await start(cat, 'github');
    assert.equal(await back('github', { error: 'access_denied', state: s.url.searchParams.get('state')! }, s.cookie), 'cancelled');
    assert.equal((await view(cat)).status, 'failed');
    const ok = token;
    for (const answer of [() => Response.json({ error: 'bad_verification_code' }), () => new Response('down', { status: 502 }), () => Promise.reject(new DOMException('slow', 'TimeoutError'))]) {
      token = answer;
      assert.equal(await link(cat, 'github', gh(3)), 'provider_error');
    }
    token = ok;
    assert.equal(await link(cat, 'github', gh(3, { id: undefined })), 'provider_error');
    assert.equal(await link(cat, 'gitlab', gl(3, { state: 'blocked' })), 'not_active');
    const v = await view(cat);
    assert.deepEqual([v.status, v.allowed, v.connections.length], ['failed', false, 0]);
  });
  await t('one GitHub account belongs to one ChekueIT account, also with the same email or a new name', async () => {
    assert.equal(await link(bob, 'github', gh(1, { login: 'renamed', email: `test-ann-${run}@example.com` })), 'in_use');
    assert.equal((await view(bob)).allowed, false);
    assert.equal((await view(ann)).connections[0].username, 'dev-1');
    assert.equal(await link(ann, 'github', gh(9)), 'other_account');
    const { saveIdentity } = await import('../src/server/developerIdentity.ts');
    const p = { instance: 'github.com', id: String(number + 50), username: 'race', displayName: null, email: null, avatarUrl: null, profileUrl: null, active: true };
    const race = await Promise.all([saveIdentity(bob.id, 'github', p), saveIdentity(cat.id, 'github', p)]);
    assert.deepEqual([...race].sort(), ['connected', 'in_use']);
    await sql`DELETE FROM developer_identities WHERE username = 'race' AND user_id = ANY(${users})`;
    await sql`DELETE FROM developer_verifications WHERE user_id = ANY(${[bob.id, cat.id]})`;
  });
  await t('signed out or suspended while at the provider: nothing is connected', async () => {
    profile = gh(4);
    let s = await start(bob, 'github');
    await sql`DELETE FROM neon_auth.session WHERE "userId"::text = ${bob.id}`;
    assert.equal(await back('github', { code: 'c', state: s.url.searchParams.get('state')! }, s.cookie), 'signed_out');
    await signIn(bob);
    s = await start(bob, 'github');
    await sql`UPDATE app_users SET status = 'suspended' WHERE id = ${bob.id}`;
    assert.equal(await back('github', { code: 'c', state: s.url.searchParams.get('state')! }, s.cookie), 'signed_out');
    await sql`UPDATE app_users SET status = 'active' WHERE id = ${bob.id}`;
    assert.equal((await view(bob)).connections.length, 0);
  });
  await t('disconnecting: confirmed, own account only; keys stop with the last one and come back', async () => {
    const off = (u: User, b: object) => call(u, 'POST', `${ID}/disconnect`, b);
    assert.equal((await off(ann, { provider: 'github' })).json.code, 'confirmation_required');
    assert.equal((await off(bob, { provider: 'github', confirm: true })).status, 404);
    const one = (await off(ann, { provider: 'github', confirm: true })).json;
    assert.deepEqual([one.status, one.allowed, one.primaryProvider], ['verified', true, 'gitlab']);
    assert.equal((await usage(secret)).status, 200);
    const none = (await off(ann, { provider: 'gitlab', confirm: true })).json;
    assert.deepEqual([none.status, none.allowed, none.connections], ['disconnected', false, []]);
    assert.deepEqual(await usage(secret), { status: 403, code: 'DEVELOPER_NOT_VERIFIED' });
    assert.equal(await link(ann, 'github', gh(1)), 'connected');
    assert.equal((await usage(secret)).status, 200);
  });
  await t('staff can ask for it again; the person reconnects', async () => {
    const ask = (u: User, reason = 'Account looks sold') => call(u, 'POST', `/api/admin/users/${ann.id}/developer-identity`, { reason });
    const refused = await ask(bob);
    assert.ok([401, 403, 404].includes(refused.status), `status ${refused.status}`);
    assert.equal((await view(ann)).status, 'verified');
    assert.equal((await ask(boss, 'x')).status, 400);
    assert.equal((await call(boss, 'GET', `/api/admin/users/${ann.id}`)).json.developerIdentity.accounts[0].username, 'dev-1');
    assert.equal((await ask(boss)).status, 200);
    assert.equal((await ask(boss)).status, 409);
    assert.equal((await view(ann)).status, 'requires_reverification');
    assert.equal((await usage(secret)).code, 'DEVELOPER_NOT_VERIFIED');
    assert.equal(await link(ann, 'github', gh(1)), 'connected');
    assert.equal((await usage(secret)).status, 200);
  });
  await t('an unfinished attempt ends, and there is a limit per hour', async () => {
    await start(slow, 'github');
    await sql`UPDATE developer_verifications SET updated_at = now() - interval '11 minutes' WHERE user_id = ${slow.id}`;
    assert.equal((await view(slow)).status, 'failed');
    for (let n = 1; n < 10; n++) await start(slow, 'github');
    assert.equal((await call(slow, 'POST', `${ID}/connect`, { provider: 'github' })).status, 429);
  });
  await t('not set up: says so, and nothing is unlocked', async () => {
    delete process.env.GITLAB_CLIENT_SECRET;
    assert.deepEqual((await view(bob)).available, ['github']);
    assert.equal((await call(bob, 'POST', `${ID}/connect`, { provider: 'gitlab' })).status, 503);
  });
  await t('history is kept; no token, code or secret is stored or logged', async () => {
    const events = (await sql`SELECT event_type FROM developer_verification_events WHERE user_id = ${ann.id}`).map((e) => e.event_type);
    for (const e of ['started', 'linked', 'failed', 'disconnected', 'reverification_required']) assert.ok(events.includes(e), e);
    assert.ok((await sql`SELECT 1 FROM audit_logs WHERE actor_id = ${ann.id} AND action = 'DEVELOPER_IDENTITY_VERIFIED'`).length);
    const stored = JSON.stringify(await Promise.all([sql`SELECT * FROM developer_identities WHERE user_id = ANY(${users})`, sql`SELECT * FROM developer_verification_events WHERE user_id = ANY(${users})`, sql`SELECT * FROM audit_logs WHERE actor_id = ANY(${users})`]));
    for (const bad of [TOKEN, 'the-code', 'gh-secret-value', 'gl-secret-value', 'private@example.com']) {
      assert.ok(!stored.includes(bad), `stored: ${bad}`);
      assert.ok(!logged.some((l) => l.includes(bad)), `logged: ${bad}`);
    }
  });
} finally {
  globalThis.fetch = real;
  await tidy(async () => {
    await sql`DELETE FROM audit_logs WHERE actor_id = ANY(${users})`;
    await sql`DELETE FROM neon_auth.session WHERE "userId"::text = ANY(${users})`;
  });
}
await finish();
