/**
 * Notifications end to end, in this process, against the database in .env:
 * a user reports a scam, a moderator approves it through the real admin API,
 * and every account sees it in GET /api/data/notifications. Also announcements
 * and the personal notifications (report outcomes, organisations, plans, limits).
 *
 * Run: npm run test:notifications   (development database only)
 */
import assert from 'node:assert/strict';
import { call, finish, makeAdmin, run, sql, t, user, users, type User } from './lib/worker-harness.mts';

const { meterCheck, usageWindow, userSubject } = await import('../src/server/usage.ts');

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
const alertFor = async (id: string) => (await sql`SELECT id FROM notifications WHERE report_id = ${id}`)[0]?.id as string | undefined;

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
  const decide = async (reportId: string, decision: string) => {
    const [{ indicator_id }] = await sql`SELECT indicator_id FROM community_reports WHERE id = ${reportId}`;
    return call(moderator, 'POST', `/api/admin/community/indicators/${indicator_id}/review`, { decision, reason: 'Automated test' });
  };
  await t('submitting and approving a report alert nobody', async () => {
    publicId = await report(reporter, { category: 'fake_website', subject: `https://${host}/login`, visibility: 'public' });
    assert.equal(await alertFor(publicId), undefined);
    const r = await review(publicId, 'approve', { publicSummary: 'A copy of a bank login page asks for your PIN. Call 08031234567.' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(await alertFor(publicId), undefined);
  });
  await t('an alert left from when approval sent one stays hidden until the scam is confirmed', async () => {
    const id = `ntf_${run.replace(/[^a-f0-9]/g, '').padEnd(20, '0').slice(0, 20)}`;
    await sql`INSERT INTO notifications (id, kind, report_id) VALUES (${id}, 'scam_report', ${publicId})`;
    assert.ok(!(await mine(reader)).items.some((i) => i.id === id));
    await sql`DELETE FROM notifications WHERE id = ${id}`;
  });
  await t('confirming the scam alerts every account once, with the link and the public summary', async () => {
    // Two moderators at once: one confirmation counts.
    const both = await Promise.all([decide(publicId, 'confirm'), decide(publicId, 'confirm')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    firstAlert = (await alertFor(publicId))!;
    assert.ok(firstAlert);
    for (const u of [reporter, second, reader, moderator]) {
      const about = (await mine(u)).items.filter((i) => i.subject?.value.includes(host));
      assert.equal(about.length, 1, 'one entry per scam');
      assert.equal(about[0].id, firstAlert);
      assert.ok(about[0].unread);
      assert.equal(about[0].title, 'Confirmed scam: fake website');
      assert.match(about[0].body!, /bank login page/);
      assert.ok(!about[0].body!.includes('08031234567'), 'phone number removed');
    }
  });
  await t('reopening hides the alert; confirming again brings the same one back as unread', async () => {
    assert.equal((await call(reader, 'POST', '/api/data/notifications/seen', { id: firstAlert })).status, 200);
    assert.equal((await decide(publicId, 'reopen')).status, 200);
    assert.ok(!(await mine(reader)).items.some((i) => i.id === firstAlert));
    assert.equal((await decide(publicId, 'confirm')).status, 200);
    assert.equal(await alertFor(publicId), firstAlert);
    assert.ok((await mine(reader)).items.find((i) => i.id === firstAlert)?.unread);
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
  await t('a confirmed scam from a private report is named, without what the reporter wrote', async () => {
    const id = await report(second, { category: 'phone_number', subject: `0803${String(parseInt(run, 16)).padStart(7, '0').slice(-7)}`, visibility: 'private' });
    assert.equal((await review(id, 'approve')).status, 200);
    assert.equal((await decide(id, 'confirm')).status, 200);
    const alert = await alertFor(id);
    const item = (await mine(reader)).items.find((i) => i.id === alert)!;
    assert.equal(item.title, 'Confirmed scam: scam phone number');
    assert.ok(item.subject?.value);
    assert.match(item.body!, /confirmed this is a scam/);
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
  await t('plan change by support, and check limits at 50%, 80% and 100% (once each)', async () => {
    const r = await call(boss, 'POST', `/api/admin/users/${second.id}/plan`, { planId: 'personal_plus', reason: 'Automated test' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const { period } = await usageWindow(second.id);
    const check = () => meterCheck({ uid: second.id, isAdmin: false, ip: '192.0.2.1', secret: 'test', kind: 'url' });
    await sql`INSERT INTO usage_counters (subject, period, used) VALUES (${userSubject(second.id)}, ${period}, 24)`;
    const at = async (n: number) => {
      await sql`UPDATE usage_counters SET used = ${n} WHERE subject = ${userSubject(second.id)}`;
      // Past checks move back, so the per-minute limit does not get in the way.
      await sql`UPDATE usage_events SET created_at = created_at - interval '2 hours' WHERE user_id = ${second.id}`;
      await check();
    };
    await at(24);
    await at(39);
    await at(39);
    await at(49);
    const titles = (await mine(second)).items.filter((i) => ['usage', 'billing'].includes(i.kind)).map((i) => i.title);
    assert.deepEqual(titles, ["You've used all your checks", "You've used 80% of your checks", "You've used 50% of your checks", 'Your plan was changed']);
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
  await finish();
}
