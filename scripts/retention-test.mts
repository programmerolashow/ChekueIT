/**
 * Report retention with throwaway accounts (npm run test:retention). Uses the
 * database in .env, and only ever deletes the test accounts' own reports.
 */
import assert from 'node:assert/strict';
import { call, finish, sql, t, user, type User } from './lib/worker-harness.mts';

const { deleteExpiredReports, deleteOldRequestLogs, warnBeforeDeletion } = await import('../src/server/retention.ts');
const [a, b] = await Promise.all([user('keep30'), user('keep90')]);
const only = [a.id, b.id];
await sql`UPDATE app_users SET retention_days = 30 WHERE id = ${a.id}`;

const report = (u: User, tag: string, daysOld: number) => sql`
  INSERT INTO verifications (id, reference_id, owner_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload, created_at)
  VALUES (${`ver_${tag}_${u.id.slice(0, 8)}`}, ${`REF-${tag}`}, ${u.id}, 'url', ${tag}, 1, 'Low Risk', 'SAFE INDICATORS', '-', '{}'::jsonb, now() - make_interval(days => ${daysOld}::int, hours => 1))`;
const agreement = (u: User, hex: string, daysOld: number) => sql`
  INSERT INTO agreement_analyses (id, owner_id, reference_id, title, document_type, source_kind, risk_score, risk_band, report, created_at)
  VALUES (${`agr_${hex.repeat(16)}${u.id.slice(0, 8)}`}, ${u.id}, 'REF-1', 'Terms', 'terms', 'text', 1, 'Low Concern', '{}'::jsonb, now() - make_interval(days => ${daysOld}::int, hours => 1))`;
const left = async (u: User) => (await sql`SELECT subject_title FROM verifications WHERE owner_id = ${u.id} ORDER BY 1`).map((r) => r.subject_title);
const notices = async (u: User) => (await sql`SELECT body FROM notifications WHERE user_id = ${u.id} AND title = 'Old reports will be deleted soon'`).map((r) => String(r.body));

const security = (u: User, hex: string, daysOld: number) => sql`
  INSERT INTO security_assessments (id, user_id, kind, subject, level, risk_score, report, created_at)
  VALUES (${`nsa_${hex.repeat(12)}${u.id.slice(0, 8)}`}, ${u.id}, 'wifi', 'Test', 'low', 1, '{}'::jsonb, now() - make_interval(days => ${daysOld}::int, hours => 1))`;

await Promise.all([
  security(a, 'a', 5), security(a, 'b', 45),
  report(a, 'd10', 10), report(a, 'd25', 25), report(a, 'd29', 29), report(a, 'd31', 31),
  report(b, 'd31', 31), report(b, 'd89', 89), report(b, 'd91', 91), agreement(a, 'a', 5), agreement(a, 'b', 40),
]);

await t('the count shown before shortening the period', async () => {
  const count = async (days: string) => call(b, 'GET', `/api/data/me/reports-older-than?days=${days}`);
  assert.deepEqual([(await count('30')).json.count, (await count('365')).json.count, (await count('0')).status], [3, 0, 400]);
});
await t('a chosen period: only reports past it are deleted', async () => {
  assert.deepEqual(await deleteExpiredReports(only), { reports: 1, agreements: 1, security: 1 });
  assert.deepEqual([await left(a), await left(b)], [['d10', 'd25', 'd29'], ['d31', 'd89', 'd91']]);
  assert.deepEqual(await deleteExpiredReports(only), { reports: 0, agreements: 0, security: 0 });
});
await t('a week\'s notice, once a month', async () => {
  await warnBeforeDeletion(only);
  await warnBeforeDeletion(only);
  const [na, nb] = [await notices(a), await notices(b)];
  assert.deepEqual([na.length, nb.length], [1, 1]);
  assert.match(na[0], /^2 saved reports .* 30 days/);
  assert.match(nb[0], /^2 saved reports .* 90 days/);
});
const aged = (u: User, days: number) => sql`UPDATE notifications SET created_at = now() - make_interval(days => ${days}::int) WHERE user_id = ${u.id}`;
await t('when the plan decides, nothing goes before the notice is a week old', async () => {
  assert.deepEqual(await deleteExpiredReports(only), { reports: 0, agreements: 0, security: 0 });
  await aged(b, 8);
  assert.equal((await deleteExpiredReports(only)).reports, 1);
  assert.deepEqual(await left(b), ['d31', 'd89']);
});
await t('API request logs go after 13 months, unless there is a legal hold', async () => {
  const log = (u: User, tag: string, age: string) => sql`INSERT INTO api_requests (id, owner_id, environment, method, endpoint, status_code, duration_ms, created_at)
    VALUES (${`req_${tag}_${u.id}`}, ${u.id}, 'test', 'GET', '/v1/usage', 200, 1, now() - ${age}::interval)`;
  const logs = async (u: User) => (await sql`SELECT split_part(id, '_', 2) AS tag FROM api_requests WHERE owner_id = ${u.id} ORDER BY 1`).map((r) => r.tag);
  await Promise.all([log(a, 'new', '12 months'), log(a, 'old', '13 months 1 hour'), log(b, 'old', '20 months')]);
  await sql`UPDATE app_users SET legal_hold_at = now() WHERE id = ${b.id}`;
  assert.equal(await deleteOldRequestLogs(only), 1);
  assert.deepEqual([await logs(a), await logs(b)], [['new'], ['old']]);
  await sql`UPDATE app_users SET legal_hold_at = NULL WHERE id = ${b.id}`;
  assert.equal(await deleteOldRequestLogs(only), 1);
  await sql`DELETE FROM api_requests WHERE owner_id = ANY(${only}::text[])`;
});
await t('how long each plan keeps reports', async () => {
  const keep = async (u: User) => (await sql`SELECT report_keep_days(${u.id}) AS d`)[0].d;
  const plan = (u: User, id: string, state = 'active', ended: string | null = null) => sql`
    INSERT INTO subscriptions (id, user_id, plan_id, billing_interval, status, current_period_start, current_period_end, ended_at)
    VALUES (${`sub_${u.id.replaceAll('-', '').slice(0, 24)}`}, ${u.id}, ${id}, 'monthly', ${state}, now() - interval '10 days', now() + interval '20 days', now() - ${ended}::interval)
    ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, status = EXCLUDED.status, ended_at = EXCLUDED.ended_at`;
  assert.deepEqual([await keep(a), await keep(b)], [30, 90]);
  await plan(b, 'personal_plus');
  assert.equal(await keep(b), 365);
  await plan(b, 'personal_unlimited');
  assert.equal(await keep(b), null, 'for ever');
  await plan(b, 'personal_unlimited', 'cancelled', '80 days');
  assert.equal(await keep(b), null, 'an ended plan still counts for 90 days');
  await plan(b, 'personal_unlimited', 'suspended');
  assert.equal(await keep(b), null, 'a suspended plan loses nothing');
  await plan(b, 'personal_unlimited', 'cancelled', '91 days');
  assert.equal(await keep(b), 90);
});
await t('a plan that ended: an old notice about another period is not enough', async () => {
  await sql`UPDATE notifications SET dedupe_key = replace(dedupe_key, ':90:', ':365:') WHERE user_id = ${b.id}`;
  await report(b, 'd200', 200);
  assert.equal((await deleteExpiredReports(only)).reports, 0);
  await warnBeforeDeletion(only);
  assert.equal((await notices(b)).length, 2);
});
await t('Settings: choose a period, or go back to the plan', async () => {
  const set = async (retentionDays: unknown) => (await call(b, 'PATCH', '/api/data/me', { retentionDays })).status;
  const now = async () => (await sql`SELECT retention_days AS d FROM app_users WHERE id = ${b.id}`)[0].d;
  assert.deepEqual([await set(180), await now()], [200, 180]);
  assert.deepEqual([(await call(b, 'PATCH', '/api/data/me', { displayName: 'Same period' })).status, await now()], [200, 180]);
  assert.deepEqual([await set(null), await now()], [200, null]);
  assert.deepEqual([await set(0), await set('x')], [400, 400]);
});
await finish();
