/** Network & device security, end to end with throwaway accounts (npm run test:security-api). Uses the database in .env. */
import assert from 'node:assert/strict';
import { call, finish, sql, t, user } from './lib/worker-harness.mts';

const { remindSecurityChecks, savedSecurityFor } = await import('../src/server/security/store.ts');
const API = '/api/data/security';
const [ada, eve] = await Promise.all([user('ada'), user('eve')]);
let id = '';

await t('sign-in is needed everywhere', async () => {
  const all = await Promise.all([['GET', '/overview'], ['GET', '/assessments'], ['GET', '/assessments/x'], ['DELETE', '/assessments/x'], ['POST', '/wifi'], ['POST', '/device'], ['PUT', '/reminders']].map(([m, p]) => call(null, m, API + p, m === 'POST' || m === 'PUT' ? {} : undefined)));
  assert.deepEqual(all.map((r) => r.status), Array(7).fill(401));
});
await t('empty at first: no score, nothing claimed', async () => {
  const { json } = await call(ada, 'GET', `${API}/overview`);
  assert.equal(json.overview.score, null);
  assert.ok(json.overview.areas.every((a: { score: unknown }) => a.score === null));
});
await t('a Wi-Fi check is saved without the password or the page address', async () => {
  const r = await call(ada, 'POST', `${API}/wifi`, { ssid: 'Cafe One', place: 'restaurant', security: 'open', nameConfirmed: 'no', password: 'hunter2secret', portalUrl: 'https://wifi.example.com/?token=topsecret' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  id = r.json.assessment.id;
  const [row] = await sql`SELECT row_to_json(s)::text AS all FROM security_assessments s WHERE id = ${id}`;
  assert.doesNotMatch(String(row.all), /hunter2secret|topsecret/);
  assert.deepEqual((await call(ada, 'GET', `${API}/assessments/${id}`)).json.assessment, r.json.assessment);
});
await t('bad input gives a clear 400', async () => {
  assert.equal((await call(ada, 'POST', `${API}/wifi`, { security: 'nope' })).status, 400);
  assert.equal((await call(ada, 'POST', `${API}/device`, {})).status, 400);
});
await t('nobody else can read or delete it', async () => {
  assert.equal((await call(eve, 'GET', `${API}/assessments/${id}`)).status, 404);
  assert.equal((await call(eve, 'DELETE', `${API}/assessments/${id}`)).status, 404);
  assert.deepEqual((await call(eve, 'GET', `${API}/assessments`)).json.assessments, []);
});
await t('two finished areas give a score; an inconclusive one does not', async () => {
  await call(ada, 'POST', `${API}/device`, { platform: 'ios' });
  assert.equal((await call(ada, 'GET', `${API}/overview`)).json.overview.score, null);
  await call(ada, 'POST', `${API}/device`, { platform: 'ios', answers: { sharing: 'no', auto_join: 'no', updates: 'yes', screen_lock: 'yes' } });
  const o = (await call(ada, 'GET', `${API}/overview`)).json.overview;
  assert.equal(o.scoredAreas, 2);
  assert.equal(o.score, Math.round(o.areas.filter((a: any) => a.score !== null).reduce((n: number, a: any) => n + a.score, 0) / 2));
});
await t('all four self-checks save, and a repeat shows what changed', async () => {
  for (const kind of ['dns', 'privacy', 'bluetooth']) assert.equal((await call(ada, 'POST', `${API}/device`, { kind, platform: 'android', answers: { updates: 'yes' } })).json.assessment.kind, kind);
  const first = await call(ada, 'POST', `${API}/device`, { kind: 'dns', platform: 'windows', answers: { router: 'no', changed: 'yes' } });
  assert.equal(first.json.change, null, 'another device is not compared');
  const second = await call(ada, 'POST', `${API}/device`, { kind: 'dns', platform: 'windows', answers: { router: 'yes', changed: 'yes' } });
  assert.equal(second.json.change.previousScore, first.json.assessment.score);
  assert.equal(second.json.change.gone.length, 1);
  assert.deepEqual((await call(ada, 'GET', `${API}/assessments/${second.json.assessment.id}`)).json.change, second.json.change);
});
await t('Sentry gets my checks without the network name', async () => {
  const s = JSON.stringify(await savedSecurityFor(ada.id));
  assert.match(s, /Open network/);
  assert.doesNotMatch(s, /Cafe One/);
  assert.equal((await savedSecurityFor(eve.id)).checks.length, 0);
});
await t('reminders: off by default, one a month, only when a check is old', async () => {
  const count = async () => Number((await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${ada.id} AND page = 'security'`)[0].n);
  await sql`UPDATE security_assessments SET created_at = now() - interval '29 days' WHERE user_id = ${ada.id} AND kind = 'bluetooth'`;
  await remindSecurityChecks([ada.id]);
  assert.equal(await count(), 0);
  assert.equal((await call(ada, 'PUT', `${API}/reminders`, { on: 'yes' })).status, 400);
  assert.equal((await call(ada, 'PUT', `${API}/reminders`, { on: true })).status, 200);
  assert.equal((await call(ada, 'GET', `${API}/overview`)).json.overview.reminders, true);
  await remindSecurityChecks([ada.id, eve.id]);
  await remindSecurityChecks([ada.id, eve.id]);
  assert.equal(await count(), 1);
});
await t('the daily cap holds', async () => {
  await sql`INSERT INTO security_assessments (id, user_id, kind, subject, level, risk_score, report) SELECT 'nsa_' || substr(md5(${eve.id} || g), 1, 20), ${eve.id}, 'wifi', 'x', 'low', 1, '{}'::jsonb FROM generate_series(1, 50) g`;
  assert.equal((await call(eve, 'POST', `${API}/wifi`, { place: 'home' })).status, 429);
});
await t('delete removes it', async () => {
  assert.equal((await call(ada, 'DELETE', `${API}/assessments/${id}`)).status, 200);
  assert.equal((await call(ada, 'GET', `${API}/assessments/${id}`)).status, 404);
});
await finish();
