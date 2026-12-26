/**
 * Report retention with throwaway accounts (npm run test:retention). Uses the
 * database in .env, and only ever deletes the test accounts' own reports.
 */
import assert from 'node:assert/strict';
import { call, finish, sql, t, user, type User } from './lib/worker-harness.mts';

const { deleteExpiredReports, warnBeforeDeletion } = await import('../src/server/retention.ts');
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
  VALUES (${`nsa_${hex.repeat(20)}`}, ${u.id}, 'wifi', 'Test', 'low', 1, '{}'::jsonb, now() - make_interval(days => ${daysOld}::int, hours => 1))`;

await Promise.all([
  security(a, 'a', 5), security(a, 'b', 45),
  report(a, 'd10', 10), report(a, 'd25', 25), report(a, 'd29', 29), report(a, 'd31', 31),
  report(b, 'd31', 31), report(b, 'd89', 89), report(b, 'd91', 91), agreement(a, 'a', 5), agreement(a, 'b', 40),
]);

await t('the count shown before shortening the period', async () => {
  const count = async (days: string) => call(b, 'GET', `/api/data/me/reports-older-than?days=${days}`);
  assert.deepEqual([(await count('30')).json.count, (await count('365')).json.count, (await count('0')).status], [3, 0, 400]);
});
await t('only reports past their own owner\'s period are deleted', async () => {
  assert.deepEqual(await deleteExpiredReports(only), { reports: 2, agreements: 1, security: 1 });
  assert.deepEqual([await left(a), await left(b)], [['d10', 'd25', 'd29'], ['d31', 'd89']]);
  assert.deepEqual(await deleteExpiredReports(only), { reports: 0, agreements: 0, security: 0 });
});
await t('a week\'s notice, once a month', async () => {
  await warnBeforeDeletion(only);
  await warnBeforeDeletion(only);
  const [na, nb] = [await notices(a), await notices(b)];
  assert.deepEqual([na.length, nb.length], [1, 1]);
  assert.match(na[0], /^2 saved reports .* 30 days/);
  assert.match(nb[0], /^1 saved report .* 90 days/);
});
await finish();
