/** Network & device security, end to end with throwaway accounts (npm run test:security-api). Uses the database in .env. */
import assert from 'node:assert/strict';
import { call, finish, sql, t, user } from './lib/worker-harness.mts';

const API = '/api/data/security';
const [ada, eve] = await Promise.all([user('ada'), user('eve')]);
let id = '';

await t('sign-in is needed everywhere', async () => {
  const all = await Promise.all([['GET', '/overview'], ['GET', '/assessments'], ['GET', '/assessments/x'], ['DELETE', '/assessments/x'], ['POST', '/wifi'], ['POST', '/device']].map(([m, p]) => call(null, m, API + p, m === 'POST' ? {} : undefined)));
  assert.deepEqual(all.map((r) => r.status), [401, 401, 401, 401, 401, 401]);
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
await t('the daily cap holds', async () => {
  await sql`INSERT INTO security_assessments (id, user_id, kind, subject, level, risk_score, report) SELECT 'nsa_' || substr(md5(${eve.id} || g), 1, 20), ${eve.id}, 'wifi', 'x', 'low', 1, '{}'::jsonb FROM generate_series(1, 50) g`;
  assert.equal((await call(eve, 'POST', `${API}/wifi`, { place: 'home' })).status, 429);
});
await t('delete removes it', async () => {
  assert.equal((await call(ada, 'DELETE', `${API}/assessments/${id}`)).status, 200);
  assert.equal((await call(ada, 'GET', `${API}/assessments/${id}`)).status, 404);
});
await finish();
