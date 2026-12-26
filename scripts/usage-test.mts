/**
 * Plan limits, against the database in .env (DATABASE_URL): the numbers of every
 * plan, monthly / hourly / per-minute limits on checks, Sentry messages, team
 * sharing, usage months, notices, parallel requests and refunds.
 *
 * Test accounts have ids starting "test_usage_" and are deleted at the end.
 * Run: npm run test:usage
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { db } from '../src/server/db.ts';
import { historyDaysFor, levelReached, meterCheck, meterSentry, refundCheck, sentrySubject, sentryUsageFor, usageWindow, usedIn, userSubject } from '../src/server/usage.ts';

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

const sql = db();
const run = Date.now().toString(36);
const check = (uid: string) => meterCheck({ uid, isAdmin: false, ip: '192.0.2.1', secret: 'test', kind: 'url' });
const used = async (uid: string) => usedIn(userSubject(uid), (await usageWindow(uid)).period);
/** Puts the counter at `n` for this account's current month. */
const setUsed = async (subject: string, uid: string, n: number) => sql`INSERT INTO usage_counters (subject, period, used) VALUES (${subject}, ${(await usageWindow(uid)).period}, ${n})
  ON CONFLICT (subject, period) DO UPDATE SET used = excluded.used`;
/** Moves this account's past checks back in time so a window clears. */
const age = (uid: string, minutes: number) => sql`UPDATE usage_events SET created_at = created_at - make_interval(mins => ${minutes}::int) WHERE user_id = ${uid}`;

async function account(name: string, type: 'personal' | 'business' | 'developer'): Promise<string> {
  const id = `test_usage_${name}_${run}`;
  await sql`INSERT INTO app_users (id, email, display_name, account_type) VALUES (${id}, ${`${id}@example.com`}, 'Usage test', ${type})`;
  return id;
}

async function cleanup() {
  await sql`DELETE FROM usage_events WHERE user_id LIKE 'test_usage_%'`;
  await sql`DELETE FROM usage_counters WHERE subject LIKE 'user:test_usage_%' OR subject LIKE 'sentry:test_usage_%'`;
  await sql`DELETE FROM organizations WHERE id LIKE 'test_usage_%'`;
  await sql`DELETE FROM app_users WHERE id LIKE 'test_usage_%'`;
}

try {
  // Each case uses its own account, so they run side by side.
  await Promise.all([
  t('every plan carries the agreed limits, and prices did not move', async () => {
    const rows = await sql`SELECT id, name, app_monthly_checks AS m, checks_per_minute AS pm, checks_per_hour AS ph, sentry_monthly_messages AS ai, history_days AS hist,
        max_members AS team, activity_days AS act, live_monthly_quota AS live, test_monthly_quota AS test, rate_per_minute AS rate, max_keys AS keys, max_webhooks AS hooks,
        price_monthly_kobo::int AS pmk, price_yearly_kobo::int AS pyk FROM api_plans`;
    const by = Object.fromEntries(rows.map((r) => [r.id, Object.values(r).slice(1)]));
    const want: Record<string, unknown[]> = {
      free: ['Free', 10, 1, 2, 10, 30, null, null, 0, 0, 10, 0, 0, 0, 0],
      personal_plus: ['Plus', 50, 2, 10, 100, 365, null, null, 0, 0, 10, 0, 0, 200000, 2160000],
      personal_unlimited: ['Scale', 200, 5, 30, 500, null, null, null, 0, 0, 10, 0, 0, 500000, 5400000],
      business_free: ['Free', 50, 5, 30, 10, null, 2, 7, 0, 500, 10, 1, 0, 0, 0],
      business_plus: ['Plus', 1500, null, null, 250, null, 5, 90, 5000, 10000, 60, 3, 2, 1000000, 10800000],
      business_pro: ['Pro', 6000, null, null, 1000, null, 15, 365, 25000, 50000, 120, 10, 5, 2500000, 27000000],
      business_unlimited: ['Scale', 20000, null, null, 3000, null, 50, 730, 100000, 150000, 300, 25, 10, 5000000, 54000000],
      developer_free: ['Free', 10, 1, 2, 10, 30, null, null, 250, 1000, 10, 1, 0, 0, 0],
      developer_plus: ['Plus', 250, 3, 15, 100, 365, null, null, 10000, 10000, 60, 3, 2, 507000, 5475600],
      developer_pro: ['Pro', 1000, 5, 30, 250, null, null, null, 50000, 50000, 120, 10, 5, 1215000, 13122000],
      developer_unlimited: ['Scale', 3000, 10, 60, 500, null, null, null, 150000, 150000, 300, 25, 10, 2500000, 27000000],
    };
    for (const [id, w] of Object.entries(want)) assert.deepEqual(by[id], w, id);
    assert.equal((await sql`SELECT 1 FROM api_plans WHERE name ILIKE '%unlimited%' OR description ILIKE '%unlimited%'`).length, 0);
  }),

  t('parallel checks on Personal Free: exactly 1 a minute passes', async () => {
    const uid = await account('parallel', 'personal');
    const rs = await Promise.all(Array.from({ length: 6 }, () => check(uid)));
    assert.equal(rs.filter((r) => r.ok).length, 1);
    const no = rs.find((r) => !r.ok);
    assert.ok(no && no.ok === false && no.scope === 'plan_minute');
    const wait = no.retryAfterSeconds ?? 0;
    assert.ok(wait > 0 && wait <= 60, `wait ${wait}s`);
    assert.equal(await used(uid), 1);
  }),

  t('hourly limit: the 3rd check in an hour is refused, then allowed later', async () => {
    const uid = await account('hour', 'personal');
    for (let i = 0; i < 2; i++) {
      assert.equal((await check(uid)).ok, true, `check ${i + 1}`);
      await age(uid, 2);
    }
    const r = await check(uid);
    assert.ok(r.ok === false && r.scope === 'plan_hour' && r.limit === 2);
    await age(uid, 60);
    assert.equal((await check(uid)).ok, true);
  }),

  t('monthly limit: 10 on Personal Free, and it wins over the short limits', async () => {
    const uid = await account('month', 'personal');
    await setUsed(userSubject(uid), uid, 9);
    assert.equal((await check(uid)).ok, true);
    const r = await check(uid);
    assert.ok(r.ok === false && r.scope === 'plan_monthly' && r.limit === 10 && r.used === 10);
  }),

  t('a failed check is refunded from the month', async () => {
    const uid = await account('refund', 'personal');
    const r = await check(uid);
    assert.ok(r.ok === true);
    await refundCheck(r.reservation);
    assert.equal(await used(uid), 0);
  }),

  t('Organisation Free allows 5 checks a minute', async () => {
    const uid = await account('org', 'business');
    const rs = await Promise.all(Array.from({ length: 7 }, () => check(uid)));
    assert.equal(rs.filter((r) => r.ok).length, 5);
  }),

  t('Organisation Plus has no per-minute limit', async () => {
    const uid = await account('paid', 'business');
    await sql`INSERT INTO api_accounts (user_id, plan_id) VALUES (${uid}, 'business_plus')`;
    const rs = await Promise.all(Array.from({ length: 12 }, () => check(uid)));
    assert.equal(rs.filter((r) => r.ok).length, 12);
  }),

  t('Sentry messages: 8 at once with 7 left, exactly 7 pass; refund gives one back; checks are untouched', async () => {
    const uid = await account('sentry', 'personal');
    await setUsed(sentrySubject(uid), uid, 3);
    const rs = await Promise.all(Array.from({ length: 8 }, () => meterSentry(uid, false)));
    const ok = rs.filter((r) => r.ok === true);
    assert.equal(ok.length, 7);
    const no = rs.find((r) => !r.ok);
    assert.ok(no && no.ok === false && no.scope === 'sentry_monthly' && no.limit === 10);
    assert.deepEqual((({ used: u, limit, remaining }) => [u, limit, remaining])(await sentryUsageFor(uid, false)), [10, 10, 0]);
    await refundCheck(ok[0].ok === true ? ok[0].reservation : null);
    assert.equal((await sentryUsageFor(uid, false)).remaining, 1);
    assert.equal(await used(uid), 0);
    // Seven Sentry messages this minute do not block a check.
    assert.equal((await check(uid)).ok, true);
    assert.equal((await meterSentry(uid, true)).ok, true, 'staff are not limited');
  }),

  t('paid months start on the subscription day, yearly plans too; free months are calendar months in Lagos', async () => {
    const uid = await account('window', 'personal');
    const free = await usageWindow(uid);
    assert.match(free.period, /^m:\d{4}-\d{2}$/);
    assert.equal(free.start.toISOString().slice(11, 19), '23:00:00', 'midnight in Lagos');
    await sql`INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end)
      VALUES (${`sub_${'a'.repeat(12)}${Date.now().toString(16).padStart(12, '0')}`}, ${uid}, 'personal_plus', 'yearly', 'active', '2027-01-31T10:20:30Z', '2028-01-31T10:20:30Z')`;
    const at = async (when: string) => (await sql`SELECT starts_at, ends_at, period FROM usage_window(${uid}, ${when}::timestamptz)`)[0];
    const feb = await at('2027-02-15T00:00:00Z');
    assert.equal(feb.period, 'c:2027-01-31T10:20');
    assert.equal(new Date(feb.ends_at).toISOString(), '2027-02-28T10:20:30.000Z', '31 Jan plus a month is 28 Feb');
    assert.equal((await at('2027-02-28T10:20:29Z')).period, 'c:2027-01-31T10:20');
    assert.equal((await at('2027-02-28T10:20:30Z')).period, 'c:2027-02-28T10:20');
    const dec = await at('2027-12-31T10:20:31Z');
    assert.equal(dec.period, 'c:2027-12-31T10:20');
    assert.equal(new Date(dec.ends_at).toISOString(), '2028-01-31T10:20:30.000Z');
  }),

  t('team members use the shared Sentry messages first, then their own', async () => {
    const [owner, member] = await Promise.all([account('towner', 'business'), account('tmember', 'personal')]);
    const org = `test_usage_org_${run}`;
    await sql`INSERT INTO organizations (id, name, sector, owner_id, verification_status) VALUES (${org}, 'Usage test org', 'Test', ${owner}, 'verified')`;
    await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${owner}, 'o@example.com', 'owner'), (${org}, ${member}, 'm@example.com', 'analyst')`;
    await setUsed(sentrySubject(owner), owner, 9);
    const first = await meterSentry(member, false);
    const second = await meterSentry(member, false);
    assert.ok(first.ok === true && first.reservation?.subject === sentrySubject(owner));
    assert.ok(second.ok === true && second.reservation?.subject === sentrySubject(member));
    assert.equal(await historyDaysFor(member), null, 'a team member sees all their reports');
    assert.equal(await historyDaysFor(await account('hist', 'personal')), 30);
  }),

  t('notices at 50, 80 and 100 percent, once each', async () => {
    assert.deepEqual([4, 5, 6, 8, 9, 10].map((n) => levelReached(n, 10)), [null, 50, null, 80, null, 100]);
    assert.equal(levelReached(5, null), null);
    const uid = await account('notice', 'personal');
    await setUsed(sentrySubject(uid), uid, 4);
    await meterSentry(uid, false);
    const n = await sql`SELECT title FROM notifications WHERE user_id = ${uid}`;
    assert.deepEqual(n.map((r) => r.title), ["You've used 50% of your Sentry messages"]);
  }),
  ]);
} finally {
  await cleanup();
}

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
