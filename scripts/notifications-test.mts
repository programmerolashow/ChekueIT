/**
 * Notifications end to end, in this process, against the database in .env:
 * a user reports a scam, a moderator approves it through the real admin API,
 * and every account sees it in GET /api/data/notifications. Also announcements
 * and the personal notifications (report outcomes, organisations, plans, limits).
 *
 * Sign-in tokens are signed here and checked against a key server on
 * localhost, so no real account is used. Test rows are deleted at the end
 * (the admin audit log is append-only and keeps its entries).
 * Run: npm run test:notifications   (development database only)
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

// "cloudflare:workers" only exists inside Workers; here its env has no bindings.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'cloudflare:workers' ? { url: 'data:text/javascript,export const env = {}', format: 'module', shortCircuit: true } : next(specifier, context),
});

const { publicKey, privateKey } = await generateKeyPair('EdDSA');
const jwk = { ...(await exportJWK(publicKey)), alg: 'EdDSA', kid: 'test' };
const keys = createServer((_, res) => res.setHeader('content-type', 'application/json').end(JSON.stringify({ keys: [jwk] })));
await new Promise<void>((r) => keys.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${(keys.address() as AddressInfo).port}`;
process.env.NEON_AUTH_BASE_URL = origin; // read when the Worker modules load, below

const { db } = await import('../src/server/db.ts');
const { sha256Hex } = await import('../src/server/adminAuth.ts');
const { meterCheck, monthPeriod, userSubject } = await import('../src/server/usage.ts');
const worker = (await import('../src/worker/index.ts')).default;
const sql = db();

const run = crypto.randomBytes(4).toString('hex');
const users: string[] = [];
type User = { id: string; token: string; session?: string };

async function user(name: string): Promise<User> {
  const id = crypto.randomUUID();
  const email = `ntf-${name}-${run}@example.com`;
  users.push(id);
  // A phone number on file, so the phone step doesn't apply.
  await sql`INSERT INTO app_users (id, email, display_name, phone, onboarding_completed_at) VALUES (${id}, ${email}, ${`Test ${name}`}, '+2348030000000', now())`;
  const token = await new SignJWT({ email, name: `Test ${name}`, emailVerified: true })
    .setProtectedHeader({ alg: 'EdDSA', kid: 'test' }).setSubject(id).setIssuer(origin).setAudience(origin).setIssuedAt().setExpirationTime('10m').sign(privateKey);
  return { id, token };
}

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} };
async function call(u: User | null, method: string, path: string, body?: unknown) {
  const res = await (worker.fetch as unknown as (r: Request, e: unknown, c: unknown) => Promise<Response>)(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(u ? { authorization: `Bearer ${u.token}` } : {}),
        ...(u?.session ? { 'x-admin-session': u.session } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), {}, ctx);
  return { status: res.status, json: (await res.json()) as any };
}
type Item = { id: string; kind: string; title: string; body: string | null; subject: { label: string; value: string } | null; page: string | null; unread: boolean };
const mine = async (u: User) => {
  const r = await call(u, 'GET', '/api/data/notifications');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json as { items: Item[]; unread: number };
};
const report = async (u: User, body: object) => {
  const r = await call(u, 'POST', '/api/data/community/reports', { description: 'They pretended to be my bank and asked for my PIN.', ...body });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.report.id as string;
};
const review = (id: string, decision: string, extra: object = {}) =>
  call(moderator, 'POST', `/api/admin/community/reports/${id}/review`, { decision, reason: 'Automated test', ...extra });
async function makeAdmin(u: User, role: string) {
  u.session = crypto.randomBytes(32).toString('hex');
  await sql`INSERT INTO admin_roles (user_id, role) VALUES (${u.id}, ${role})`;
  await sql`INSERT INTO neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${u.id}, 'Test', ${`${u.id}@example.com`}, true, now(), now())`;
  await sql`INSERT INTO neon_auth.account (id, "accountId", "providerId", "userId", "createdAt", "updatedAt") VALUES (${crypto.randomUUID()}, ${`test${u.id.slice(0, 8)}`}, 'google', ${u.id}, now(), now())`;
  await sql`INSERT INTO admin_sessions (token_hash, user_id, expires_at) VALUES (${await sha256Hex(u.session)}, ${u.id}, now() + interval '10 minutes')`;
}
const alertFor = async (id: string) => (await sql`SELECT id FROM notifications WHERE report_id = ${id}`)[0]?.id as string | undefined;

let failed = 0;
async function t(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${(e as Error).message}`);
  }
}

const [reporter, second, reader, moderator, boss] = await Promise.all(['reporter', 'second', 'reader', 'moderator', 'boss'].map(user));
const host = `fake-bank-${run}.example`;
let publicId = '';
let firstAlert = '';

try {
  await makeAdmin(moderator, 'SECURITY_ADMIN');
  await makeAdmin(boss, 'SUPER_ADMIN');

  await t('signed-out visitors are refused', async () => {
    assert.equal((await call(null, 'GET', '/api/data/notifications')).status, 401);
  });
  await t('a submitted report alerts nobody until it is approved', async () => {
    publicId = await report(reporter, { category: 'fake_website', subject: `https://${host}/login`, visibility: 'public' });
    assert.equal(await alertFor(publicId), undefined);
  });
  await t('approval alerts every account, unread, with the public summary but not the link', async () => {
    const r = await review(publicId, 'approve', { publicSummary: 'A copy of a bank login page asks for your PIN. Call 08031234567.' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    firstAlert = (await alertFor(publicId))!;
    assert.ok(firstAlert);
    for (const u of [reporter, second, reader, moderator]) {
      const item = (await mine(u)).items.find((i) => i.id === firstAlert);
      assert.ok(item?.unread);
      assert.equal(item.title, 'Scam alert: fake website');
      assert.match(item.body!, /bank login page/);
      assert.ok(!item.body!.includes('08031234567'), 'phone number removed');
      assert.equal(item.subject, null);
    }
  });
  await t('the link appears once a moderator confirms it as a scam', async () => {
    const [{ indicator_id }] = await sql`SELECT indicator_id FROM community_reports WHERE id = ${publicId}`;
    const r = await call(moderator, 'POST', `/api/admin/community/indicators/${indicator_id}/review`, { decision: 'confirm', reason: 'Automated test' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.match((await mine(reader)).items.find((i) => i.id === firstAlert)!.subject!.value, new RegExp(host));
  });
  await t('marking read is per account', async () => {
    assert.equal((await call(reader, 'POST', '/api/data/notifications/seen', { id: firstAlert })).status, 200);
    assert.equal((await mine(reader)).items.find((i) => i.id === firstAlert)!.unread, false);
    assert.equal((await mine(second)).items.find((i) => i.id === firstAlert)!.unread, true);
    assert.equal((await call(reader, 'POST', '/api/data/notifications/seen', { id: 'x' })).status, 400);
  });
  await t('a second report of the same scam does not alert everyone again', async () => {
    const id = await report(second, { category: 'fake_website', subject: `https://${host}/login`, visibility: 'private' });
    assert.equal((await review(id, 'approve')).status, 200);
    assert.equal(await alertFor(id), undefined);
  });
  await t('a private report alerts with the type of scam only', async () => {
    const id = await report(second, { category: 'phone_number', subject: `0803${String(parseInt(run, 16)).padStart(7, '0').slice(-7)}`, visibility: 'private' });
    assert.equal((await review(id, 'approve')).status, 200);
    const item = (await mine(reader)).items.find((i) => i.title === 'Scam alert: scam phone number' && i.unread)!;
    assert.equal(item.id, await alertFor(id));
    assert.match(item.body!, /this kind of scam/);
    assert.equal(item.subject, null);
    assert.ok(!JSON.stringify(item).includes('PIN'), 'description is not exposed');
  });
  await t('rejected reports alert nobody', async () => {
    const id = await report(reporter, { category: 'email_address', subject: `scam-${run}@example.com` });
    assert.equal((await review(id, 'reject')).status, 200);
    assert.equal(await alertFor(id), undefined);
  });
  await t('withdrawing the approval removes the alert for everyone', async () => {
    assert.equal((await review(publicId, 'reject')).status, 200);
    assert.ok(!(await mine(second)).items.some((i) => i.id === firstAlert));
  });
  await t('only the reporter hears about their own report', async () => {
    const own = (await mine(reporter)).items.filter((i) => i.kind === 'report_update').map((i) => i.title);
    assert.deepEqual(own, ['Your report was not accepted', 'Your report was not accepted', 'Your report was approved']);
    assert.ok(!(await mine(reader)).items.some((i) => i.kind === 'report_update'));
  });
  await t('announcements: super admin only, reach everyone, can be removed', async () => {
    const message = { title: `Test ${run}`, body: 'This is an automated test message.', reason: 'Automated test' };
    assert.equal((await call(moderator, 'POST', '/api/admin/announcements', message)).status, 403);
    assert.equal((await call(boss, 'POST', '/api/admin/announcements', { ...message, body: 'short' })).status, 400);
    const sent = await call(boss, 'POST', '/api/admin/announcements', message);
    assert.equal(sent.status, 201, JSON.stringify(sent.json));
    try {
      for (const u of [reporter, reader]) assert.ok((await mine(u)).items.some((i) => i.id === sent.json.id && i.unread && i.title === message.title));
    } finally {
      assert.equal((await call(boss, 'DELETE', `/api/admin/announcements/${sent.json.id}`, { reason: 'Automated test' })).status, 200);
    }
    assert.ok(!(await mine(reader)).items.some((i) => i.id === sent.json.id));
  });
  await t('organisation review tells the owner', async () => {
    const id = `org_test_${run}`;
    await sql`INSERT INTO organizations (id, name, sector, owner_id, org_type) VALUES (${id}, 'Test Org', 'Testing', ${reader.id}, 'business')`;
    try {
      const r = await call(boss, 'POST', `/api/admin/organizations/${id}/review`, { decision: 'request_info', reason: 'Send your CAC certificate.' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      const item = (await mine(reader)).items.find((i) => i.kind === 'organization')!;
      assert.equal(item.title, 'Your organisation needs more information');
      assert.match(item.body!, /CAC certificate/);
      assert.equal(item.page, 'organization');
    } finally {
      await sql`DELETE FROM organizations WHERE id = ${id}`;
    }
  });
  await t('plan change by support, and check limits at 80% and 100% (once each)', async () => {
    const r = await call(boss, 'POST', `/api/admin/users/${second.id}/plan`, { planId: 'personal_plus', reason: 'Automated test' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const period = monthPeriod();
    const check = () => meterCheck({ uid: second.id, isAdmin: false, ip: '192.0.2.1', secret: 'test', kind: 'url' });
    await sql`INSERT INTO usage_counters (subject, period, used) VALUES (${userSubject(second.id)}, ${period}, 799)`;
    await check();
    await sql`UPDATE usage_counters SET used = 799 WHERE subject = ${userSubject(second.id)}`;
    await check();
    await sql`UPDATE usage_counters SET used = 999 WHERE subject = ${userSubject(second.id)}`;
    await check();
    const titles = (await mine(second)).items.filter((i) => ['usage', 'billing'].includes(i.kind)).map((i) => i.title);
    assert.deepEqual(titles, ["You've used all your checks", "You've used 80% of your checks", 'Your plan was changed']);
  });
  await t('new accounts start with nothing unread', async () => {
    assert.equal((await mine(await user('late'))).unread, 0);
  });
} finally {
  const indicators = (await sql`SELECT DISTINCT indicator_id AS id FROM community_reports WHERE reporter_id = ANY(${users}) AND indicator_id IS NOT NULL`).map((r) => r.id);
  await sql`DELETE FROM community_reports WHERE reporter_id = ANY(${users})`;
  await sql`DELETE FROM community_indicators i WHERE id = ANY(${indicators}) AND NOT EXISTS (SELECT 1 FROM community_reports r WHERE r.indicator_id = i.id)`;
  await sql`DELETE FROM usage_events WHERE user_id = ANY(${users})`;
  await sql`DELETE FROM usage_counters WHERE subject = ANY(${users.map(userSubject)})`;
  await sql`DELETE FROM app_users WHERE id = ANY(${users})`;
  await sql`DELETE FROM neon_auth.account WHERE "userId"::text = ANY(${users})`;
  await sql`DELETE FROM neon_auth."user" WHERE id::text = ANY(${users})`;
  keys.close();
}
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
