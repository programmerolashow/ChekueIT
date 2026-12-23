/**
 * In-app check limits, against the database in .env (DATABASE_URL): free plan
 * numbers, monthly / hourly / per-minute limits, parallel requests, refunds,
 * and that paid plans have no short-term limit.
 *
 * Test accounts have ids starting "test_usage_" and are deleted at the end.
 * Run: npm run test:usage
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { db } from '../src/server/db.ts';
import { meterCheck, monthPeriod, refundCheck, usedIn, userSubject } from '../src/server/usage.ts';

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
const used = (uid: string) => usedIn(userSubject(uid), monthPeriod());
/** Moves this account's past checks back in time so a window clears. */
const age = (uid: string, minutes: number) => sql`UPDATE usage_events SET created_at = created_at - make_interval(mins => ${minutes}::int) WHERE user_id = ${uid}`;

async function account(name: string, type: 'personal' | 'business' | 'developer'): Promise<string> {
  const id = `test_usage_${name}_${run}`;
  await sql`INSERT INTO app_users (id, email, display_name, account_type) VALUES (${id}, ${`${id}@example.com`}, 'Usage test', ${type})`;
  return id;
}

async function cleanup() {
  await sql`DELETE FROM usage_events WHERE user_id LIKE 'test_usage_%'`;
  await sql`DELETE FROM usage_counters WHERE subject LIKE 'user:test_usage_%'`;
  await sql`DELETE FROM app_users WHERE id LIKE 'test_usage_%'`;
}

try {
  // Each case uses its own account, so they run side by side.
  await Promise.all([
  t('free plans carry the agreed limits', async () => {
    const rows = await sql`
      SELECT id, app_monthly_checks AS m, checks_per_minute AS pm, checks_per_hour AS ph, live_monthly_quota AS live,
             test_monthly_quota AS test, rate_per_minute AS rate, max_keys AS keys, max_webhooks AS hooks
      FROM api_plans WHERE is_default ORDER BY id`;
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    assert.deepEqual([by.free.m, by.free.pm, by.free.ph], [30, 3, 10]);
    assert.deepEqual(by.business_free, { id: 'business_free', m: 100, pm: 5, ph: 30, live: 250, test: 500, rate: 10, keys: 2, hooks: 1 });
    assert.deepEqual(by.developer_free, { id: 'developer_free', m: 50, pm: 3, ph: 15, live: 250, test: 500, rate: 10, keys: 2, hooks: 1 });
  }),

  t('8 parallel checks on Personal Free: exactly 3 pass', async () => {
    const uid = await account('parallel', 'personal');
    const rs = await Promise.all(Array.from({ length: 8 }, () => check(uid)));
    assert.equal(rs.filter((r) => r.ok).length, 3);
    const no = rs.find((r) => !r.ok);
    assert.ok(no && no.ok === false && no.scope === 'plan_minute');
    const wait = no.retryAfterSeconds ?? 0;
    assert.ok(wait > 0 && wait <= 60, `wait ${wait}s`);
    assert.equal(await used(uid), 3);
  }),

  t('hourly limit: the 11th check in an hour is refused, then allowed later', async () => {
    const uid = await account('hour', 'personal');
    for (let i = 0; i < 10; i++) {
      assert.equal((await check(uid)).ok, true, `check ${i + 1}`);
      await age(uid, 2);
    }
    const r = await check(uid);
    assert.ok(r.ok === false && r.scope === 'plan_hour' && r.limit === 10);
    await age(uid, 60);
    assert.equal((await check(uid)).ok, true);
  }),

  t('monthly limit: 30 on Personal Free, and it wins over the short limits', async () => {
    const uid = await account('month', 'personal');
    await sql`INSERT INTO usage_counters (subject, period, used) VALUES (${userSubject(uid)}, ${monthPeriod()}, 29)`;
    assert.equal((await check(uid)).ok, true);
    const r = await check(uid);
    assert.ok(r.ok === false && r.scope === 'plan_monthly' && r.limit === 30 && r.used === 30);
  }),

  t('a failed check is refunded from the month', async () => {
    const uid = await account('refund', 'personal');
    const r = await check(uid);
    assert.ok(r.ok === true);
    await refundCheck(r.reservation);
    assert.equal(await used(uid), 0);
  }),

  t('Organisation Free allows 5 a minute', async () => {
    const uid = await account('org', 'business');
    const rs = await Promise.all(Array.from({ length: 7 }, () => check(uid)));
    assert.equal(rs.filter((r) => r.ok).length, 5);
  }),

  t('Developer Free allows 3 a minute', async () => {
    const uid = await account('dev', 'developer');
    const rs = await Promise.all(Array.from({ length: 5 }, () => check(uid)));
    assert.equal(rs.filter((r) => r.ok).length, 3);
  }),

  t('paid plans have no per-minute or per-hour limit', async () => {
    const rows = await sql`SELECT id FROM api_plans WHERE NOT is_default AND (checks_per_minute IS NOT NULL OR checks_per_hour IS NOT NULL)`;
    assert.equal(rows.length, 0);
    const uid = await account('paid', 'personal');
    await sql`INSERT INTO api_accounts (user_id, plan_id) VALUES (${uid}, 'personal_plus')`;
    const rs = await Promise.all(Array.from({ length: 12 }, () => check(uid)));
    assert.equal(rs.filter((r) => r.ok).length, 12);
  }),
  ]);
} finally {
  await cleanup();
}

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
