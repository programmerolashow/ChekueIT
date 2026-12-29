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
