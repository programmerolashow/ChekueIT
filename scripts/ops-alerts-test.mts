/** Alerts about ChekueIT itself, with made-up services and throwaway accounts. Run: npm run test:ops (development database) */
import assert from 'node:assert/strict';
import { finish, giveRole, run, sql, t, user } from './lib/worker-harness.mts';

const { billingAlerts, currentAlerts, ERROR_LIMIT, tellAdministrators } = await import('../src/server/opsAlerts.ts');
const id = `test:${run}`;
const errors = `test:errors:${run}`;
const alerts = () => currentAlerts([{ id, name: 'Test service' }], errors);
const history = async (...newestFirst: string[]) => {
  await sql`DELETE FROM service_checks WHERE component = ${id}`;
  for (const [i, s] of newestFirst.entries()) await sql`INSERT INTO service_checks (component, status, checked_at) VALUES (${id}, ${s}, now() - make_interval(mins => ${i * 15}::int))`;
};
const [boss, security, billing, plain] = await Promise.all(['ops-boss', 'ops-security', 'ops-billing', 'ops-plain'].map(user));
try {
  await giveRole(boss, 'SUPER_ADMIN');
  await giveRole(security, 'SECURITY_ADMIN');
  await giveRole(billing, 'BILLING_ADMIN');

  await t('one failed check, a slow service or no history is not an alert', async () => {
    for (const h of [[], ['down'], ['down', 'operational'], ['degraded', 'degraded'], ['operational', 'down', 'operational']]) {
      await history(...h);
      assert.deepEqual(await alerts(), [], h.join());
    }
  });
  await t('two failures in a row are one alert, and it stays the same one while it lasts', async () => {
    await history('down', 'down', 'operational');
    const [a] = await alerts();
    assert.match(a.title, /Test service is down/);
    await sql`INSERT INTO service_checks (component, status) VALUES (${id}, 'down')`;
    const [b] = await alerts();
    assert.equal(b.key, a.key);
    assert.match(b.body, /last 3 checks/);
  });
  await t('recovery is told once', async () => {
    await history('operational', 'down', 'down');
    assert.match((await alerts())[0].title, /working again/);
    await history('operational', 'operational', 'down', 'down');
    assert.deepEqual(await alerts(), []);
  });
  await t('errors are told when they pile up', async () => {
    await history('operational');
    const add = (n: number) => sql`INSERT INTO service_checks (component, status) SELECT ${errors}, 'down' FROM generate_series(1, ${n}::int)`;
    await add(ERROR_LIMIT - 1);
    assert.deepEqual(await alerts(), []);
    await add(1);
    assert.match((await alerts())[0].title, /Errors are rising/);
  });
  await t('only platform administrators are told, once each', async () => {
    const only = [boss, security, billing, plain].map((u) => u.id);
    const a = { key: `ops:test:${run}`, title: 'Test service is down', body: 'Test' };
    assert.equal(await tellAdministrators(a, only), 2);
    await tellAdministrators(a, only);
    const told = await sql`SELECT user_id FROM notifications WHERE dedupe_key LIKE ${`ops:test:${run}:%`}`;
    assert.deepEqual(told.map((r) => r.user_id).sort(), [boss.id, security.id].sort());
    const mail = await sql`SELECT status FROM email_log WHERE dedupe_key LIKE ${`ops:test:${run}:%`}`;
    assert.deepEqual(mail.map((r) => r.status), ['skipped', 'skipped']); // tests have no email key
  });
  await t('a payment event without a result is an alert after 30 minutes, not before', async () => {
    const waiting = async () => Number((await billingAlerts()).find((a) => /Payment events/.test(a.title))?.body.match(/^\d+/)?.[0] ?? 0);
    const before = await waiting();
    await sql`INSERT INTO billing_events (provider, event_key, event_type) VALUES ('paystack', ${`ops-test:${run}`}, 'charge.success')`;
    assert.equal(await waiting(), before);
    await sql`UPDATE billing_events SET received_at = now() - interval '40 minutes' WHERE event_key = ${`ops-test:${run}`}`;
    assert.equal(await waiting(), before + 1);
  });
} finally {
  await sql`DELETE FROM billing_events WHERE event_key = ${`ops-test:${run}`}`;
  await sql`DELETE FROM service_checks WHERE component IN (${id}, ${errors})`;
  await sql`DELETE FROM email_log WHERE dedupe_key LIKE ${`ops:test:${run}:%`}`;
  await finish();
}
