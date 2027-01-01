/**
 * Admin sign-in end to end: a new admin creates their own sign-in and is in at
 * once, it works from then on, and nobody can use it to get more than their role.
 * Run: npm run test:admin-access   (development database only)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, finish, giveRole, makeAdmin, run, sql, t, user, type User } from './lib/worker-harness.mts';

const password = `Aa1-${crypto.randomBytes(12).toString('hex')}`;
const other = `Bb2-${crypto.randomBytes(12).toString('hex')}`;
const email = `admin-${run}@example.com`;
const reason = 'Automated test';
const mailOf = (name: string) => `test-${name}-${run}@example.com`;
const setup = (u: User, body: object = { email, password }) => call(u, 'POST', '/api/admin/session/setup', body);

const [boss, owner, fresh, plain, racer, manager, support, security, billing] = await Promise.all(['boss', 'owner', 'fresh', 'plain', 'racer', 'manager', 'support', 'security', 'billing'].map(user));
try {
  await makeAdmin(boss, 'SUPER_ADMIN');
  await giveRole(owner, 'SUPER_ADMIN');
  await giveRole(fresh, 'SUPPORT_ADMIN');
  await giveRole(racer, 'ADMIN');

  await t('someone without a role cannot create a sign-in', async () => {
    assert.equal((await setup(plain)).status, 404);
  });
  await t('a Super admin cannot create one this way', async () => {
    assert.equal((await call(owner, 'GET', '/api/admin/session')).json.canCreateCredentials, false);
    assert.equal((await setup(owner)).status, 403);
    assert.equal((await sql`SELECT 1 FROM admin_credentials WHERE user_id = ${owner.id}`).length, 0);
  });
  await t('a new admin is locked out until they create one, and weak passwords are refused', async () => {
    assert.equal((await call(fresh, 'GET', '/api/admin/me')).status, 401);
    assert.equal((await call(fresh, 'GET', '/api/admin/session')).json.canCreateCredentials, true);
    assert.equal((await setup(fresh, { email, password: 'short' })).status, 400);
    assert.equal((await setup(fresh, { email: 'nope', password })).status, 400);
  });
  await t('creating it signs them in at once, with their own role only', async () => {
    const r = await setup(fresh, { email: email.toUpperCase(), password });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    fresh.session = r.json.token;
    assert.equal((await call(fresh, 'GET', '/api/admin/me')).json.role, 'SUPPORT_ADMIN');
    assert.equal((await call(fresh, 'GET', '/api/admin/admins')).status, 403);
    assert.equal((await call(plain, 'GET', '/api/admin/me')).status, 404);
  });
  await t('it cannot be created twice, even at the same moment', async () => {
    assert.equal((await setup(fresh, { email, password: other })).status, 409);
    const both = await Promise.all([setup(racer), setup(racer, { email, password: other })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  });
  await t('the same email and password sign them in later; a wrong one does not', async () => {
    fresh.session = undefined;
    assert.equal((await call(fresh, 'POST', '/api/admin/session', { email, password: other })).status, 401);
    const r = await call(fresh, 'POST', '/api/admin/session', { email, password });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    fresh.session = r.json.token;
  });
  await t('they can change their own password', async () => {
    assert.equal((await call(fresh, 'GET', '/api/admin/security')).json.loginEmail, email);
    assert.equal((await call(fresh, 'PUT', '/api/admin/security/credentials', { currentPassword: other, newPassword: password })).status, 401);
    assert.equal((await call(fresh, 'PUT', '/api/admin/security/credentials', { currentPassword: password, newPassword: other })).status, 200);
    assert.equal((await call(fresh, 'POST', '/api/admin/session', { email, password: other })).status, 200);
  });
  await t('only a Super admin can reset a sign-in, and never another Super admin\'s', async () => {
    assert.equal((await call(fresh, 'DELETE', `/api/admin/admins/${racer.id}/credentials`, { reason })).status, 403);
    assert.equal((await call(boss, 'DELETE', `/api/admin/admins/${owner.id}/credentials`, { reason })).status, 403);
    assert.equal((await call(boss, 'DELETE', `/api/admin/admins/${fresh.id}/credentials`, { reason })).status, 200);
    assert.equal((await call(fresh, 'GET', '/api/admin/me')).status, 401);
    const r = await setup(fresh);
    assert.equal(r.status, 201);
    fresh.session = r.json.token;
  });
  await t('opening a "Needs attention" item clears it for that admin until something newer arrives', async () => {
    const ids = async (u: User) => (await call(u, 'GET', '/api/admin/notifications')).json.notifications.map((n: { id: string }) => n.id);
    const open = (u: User, tab: string) => call(u, 'POST', '/api/admin/notifications/seen', { tab });
    const refused = () => sql`INSERT INTO admin_audit_logs (id, actor_id, actor_email, actor_role, action, target_type, target_id, metadata, result)
      VALUES (${`aal_${crypto.randomBytes(8).toString('hex')}`}, ${plain.id}, 'test@example.com', 'NONE', 'TEST_REFUSED', 'route', '-', '{}'::jsonb, 'denied')`;
    const support = () => call(plain, 'POST', '/api/data/feedback', { category: 'bug_report', severityOrPriority: 'low', subject: `Test ${run}`, message: 'Automated test, safe to ignore.' });
    await support();
    await refused();
    assert.ok((await ids(boss)).includes('feedback_new') && (await ids(boss)).includes('denied_24h'));
    assert.equal((await open(boss, 'support')).status, 200);
    assert.ok(!(await ids(boss)).includes('feedback_new'));
    assert.ok((await ids(boss)).includes('denied_24h'));
    // Suites running at the same time add refused actions of their own, so allow a few tries.
    let cleared = false;
    for (let i = 0; i < 5 && !cleared; i++) {
      assert.equal((await open(boss, 'audit')).status, 200);
      cleared = !(await ids(boss)).includes('denied_24h');
    }
    assert.ok(cleared);
    assert.ok((await ids(fresh)).includes('feedback_new'), 'another admin still sees it');
    assert.equal((await open(fresh, 'audit')).status, 403);
    assert.equal((await open(boss, 'constructor')).status, 400);
    await support();
    await refused();
    assert.ok((await ids(boss)).includes('feedback_new') && (await ids(boss)).includes('denied_24h'));
    await sql`DELETE FROM feedback WHERE submitter_id = ${plain.id}`;
  });
  await t('each role opens what its job needs, and reading never allows deciding', async () => {
    await Promise.all([makeAdmin(manager, 'ADMIN'), makeAdmin(support, 'SUPPORT_ADMIN'), makeAdmin(security, 'SECURITY_ADMIN'), makeAdmin(billing, 'BILLING_ADMIN')]);
    const none = 'x'.repeat(4);
    const ids = { app: `oap_${'0'.repeat(20)}`, crp: `crp_${'0'.repeat(20)}`, ntf: `ntf_${'0'.repeat(20)}`, xfb: `xfb_${'0'.repeat(20)}`, cmp: `cmp_${'0'.repeat(20)}`, esc: `esc_${'0'.repeat(20)}` };
    // Who may use each endpoint. The super admin always may.
    const rules: Array<[string, string, User[]]> = [
      ['GET', '/overview', [manager, support, security, billing]],
      ['GET', '/announcements', [manager, support, security, billing]],
      ['GET', '/organization-requests', [manager, support]],
      ['GET', '/experience', [manager, support]],
      ['GET', '/experience/summary', [manager, support]],
      ['GET', '/community/reports', [manager, support, security]],
      ['GET', '/settings', [manager, security, billing]],
      ['GET', '/billing/overview', [manager, billing]],
      ['POST', '/announcements', []],
      ['DELETE', `/announcements/${ids.ntf}`, []],
      ['PATCH', `/experience/${ids.xfb}`, []],
      ['POST', `/organization-requests/${ids.app}/decision`, [manager]],
      ['GET', `/organization-requests/${ids.app}/documents/${none}`, [manager]],
      ['POST', `/community/reports/${ids.crp}/review`, [security]],
      ['GET', `/community/reports/${ids.crp}/evidence/0`, [security]],
      ['PUT', '/settings/upload_max_mb', []],
      ['GET', '/admins', []],
      ['GET', '/complaints', [manager, support, security, billing]],
      ['GET', `/complaints/${ids.cmp}`, [manager, support, security, billing]],
      ['POST', `/complaints/${ids.cmp}/notes`, [manager, support, security, billing]],
      ['GET', '/complaints/people', [manager, support]],
      ['POST', `/complaints/${ids.cmp}/messages`, [manager, support]],
      ['POST', `/complaints/${ids.cmp}/action`, [manager, support]],
      ['POST', `/complaints/${ids.cmp}/assign`, [manager, support]],
      ['POST', `/complaints/${ids.cmp}/escalate`, [manager, support]],
      ['POST', `/complaints/${ids.cmp}/files`, [manager, support]],
      ['PATCH', `/complaints/${ids.cmp}`, [manager, support]],
      // The Super admin is the developer.
      ['GET', '/developer-queue', []],
      ['GET', `/developer-queue/${ids.esc}`, []],
      ['POST', `/developer-queue/${ids.esc}/progress`, []],
      ['POST', `/developer-queue/${ids.esc}/return`, []],
    ];
    // Allowed calls carry an empty body or an unknown id, so nothing is changed.
    const wrong: string[] = [];
    for (const [method, path, allowed] of rules) {
      const got = await Promise.all([boss, manager, support, security, billing].map(async (u) => ({ u, status: (await call(u, method, `/api/admin${path}`, method === 'GET' ? undefined : {})).status })));
      for (const { u, status } of got) if ((status !== 403) !== (u === boss || allowed.includes(u))) wrong.push(`${method} ${path} ${u.id}: ${status}`);
    }
    assert.deepEqual(wrong, []);
  });
  await t('people are told when staff change their account, once and with the reason', async () => {
    const news = async (u: User) => (await sql`SELECT title, body FROM notifications WHERE user_id = ${u.id} AND dedupe_key LIKE 'account_news:%' ORDER BY created_at`).map((n) => `${n.title} ${n.body}`);
    const mails = async (u: User) => (await sql`SELECT kind FROM email_log WHERE user_id = ${u.id} AND kind LIKE 'account_%' ORDER BY created_at`).map((m) => m.kind);
    const why = `Sent spam ${run}`;
    for (const path of ['suspend', 'suspend', 'reactivate', 'reactivate']) assert.equal((await call(boss, 'POST', `/api/admin/users/${plain.id}/${path}`, { reason: why })).status, 200);
    // Notices go out after the answer, so give them a moment.
    const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 40 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 250)); };
    await until(async () => (await mails(plain)).length >= 2);
    const told = await news(plain);
    assert.equal(told.length, 2, told.join(' | '));
    assert.ok(told[0]!.includes('suspended') && told[0]!.includes(why) && told[1]!.includes('open again'));
    assert.deepEqual(await mails(plain), ['account_suspended', 'account_restored'], 'also by email: they cannot open the app');
    for (const role of ['SUPPORT_ADMIN', 'SUPPORT_ADMIN']) assert.equal((await call(boss, 'PUT', `/api/admin/admins/${plain.id}`, { role, reason: why })).status, 200);
    assert.equal((await call(boss, 'DELETE', `/api/admin/admins/${plain.id}`, { reason: why })).status, 200);
    await until(async () => (await news(plain)).length >= 4);
    const roles = (await news(plain)).slice(2);
    assert.equal(roles.length, 2, 'the same role again is not news');
    assert.ok(roles[0]!.includes('Support admin') && roles[1]!.includes('removed') && !roles.join().includes(why), 'the reason for a role stays with staff');
  });
  await t('the audit log is filtered by who, about whom, which action and which days', async () => {
    const list = async (q: string) => (await call(boss, 'GET', `/api/admin/audit-logs?limit=100&${q}`)).json.logs as Array<{ action: string; targetId: string; actorId: string }>;
    const about = `about=${encodeURIComponent(mailOf('plain'))}`;
    const all = await list(about);
    assert.ok(all.length >= 6 && all.every((l) => l.targetId === plain.id), 'an email finds what was done to that person');
    assert.deepEqual([...new Set((await list(`${about}&action=user%20suspend`)).map((l) => l.action))], ['USER_SUSPEND']);
    assert.ok((await list(`${about}&by=${encodeURIComponent(mailOf('boss'))}`)).length === all.length);
    assert.equal((await list(`${about}&by=${encodeURIComponent(mailOf('owner'))}`)).length, 0);
    const lagos = (days: number) => new Date(Date.now() + 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await list(`${about}&from=${lagos(0)}&to=${lagos(0)}`)).length, all.length);
    assert.equal((await list(`${about}&to=${lagos(-1)}`)).length + (await list(`${about}&from=${lagos(1)}`)).length, 0);
    assert.equal((await list('about=%25')).filter((l) => !l.targetId.includes('%')).length, 0, 'a percent sign is a character, not "everything"');
    assert.equal((await call(boss, 'GET', `/api/admin/activity?by=${encodeURIComponent(mailOf('plain'))}&limit=5`)).status, 200);
  });
  await t('the customer view shows each role only its own part', async () => {
    const parts = async (u: User) => {
      const d = (await call(u, 'GET', `/api/admin/users/${plain.id}`)).json;
      return ['subscription', 'payments', 'complaints', 'staffActions', 'activity'].filter((k) => d[k] !== null);
    };
    assert.deepEqual(await parts(boss), ['subscription', 'payments', 'complaints', 'staffActions', 'activity']);
    assert.deepEqual(await parts(support), ['complaints']);
    assert.deepEqual(await parts(billing), ['subscription', 'payments', 'complaints']);
    assert.deepEqual(await parts(security), ['complaints', 'staffActions', 'activity']);
    const seen = (await call(boss, 'GET', `/api/admin/users/${plain.id}`)).json.staffActions.map((a: { action: string }) => a.action);
    assert.ok(seen.includes('USER_SUSPEND') && seen.includes('ADMIN_ROLE_REMOVE'));
    const g = (await call(support, 'GET', '/api/admin/overview')).json.growth;
    assert.ok(['active_orgs_30d', 'new_orgs_30d', 'developers', 'new_developers_30d', 'accounts_with_key', 'accounts_calling_30d'].every((k) => Number.isInteger(g[k])), JSON.stringify(g));
  });
  await t('removing the role deletes the sign-in; a new role starts fresh', async () => {
    const entry = (await call(boss, 'GET', '/api/admin/admins')).json.admins.find((a: { userId: string }) => a.userId === fresh.id);
    assert.equal(entry.hasCredentials, true);
    assert.equal((await call(boss, 'DELETE', `/api/admin/admins/${fresh.id}`, { reason })).status, 200);
    assert.equal((await call(fresh, 'GET', '/api/admin/me')).status, 404);
    assert.equal((await call(boss, 'PUT', `/api/admin/admins/${fresh.id}`, { role: 'BILLING_ADMIN', reason })).status, 200);
    assert.equal((await call(fresh, 'GET', '/api/admin/me')).status, 401);
    assert.equal((await call(fresh, 'GET', '/api/admin/session')).json.canCreateCredentials, true);
  });
} finally {
  await finish();
}
