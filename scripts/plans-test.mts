/**
 * Plan limits through the real Worker, with throwaway accounts: API keys and
 * webhooks per plan, what counts toward the API quota, Sentry's message limit,
 * history shown, the activity log window and the billing page figures.
 * No AI and no outside service is called. Run: npm run test:plans
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, finish, run, sql, t, user, type User } from './lib/worker-harness.mts';

const { sentrySubject, usageWindow } = await import('../src/server/usage.ts');
const [dev, org, me] = await Promise.all([user('dev'), user('org'), user('me')]);
await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ${dev.id}`;
await sql`UPDATE app_users SET account_type = 'business', developer_enabled = true WHERE id = ${org.id}`;
// The history check moves its account to a bigger plan, so it has one of its own.
const reader = await user('reader');
await sql`UPDATE app_users SET account_type = 'personal' WHERE id IN (${me.id}, ${reader.id})`;
const key = (u: User, environment: 'test' | 'live') => call(u, 'POST', '/api/data/api-keys', { name: `Plan test ${environment}`, environment });
const hook = (u: User) => call(u, 'POST', '/api/data/developer/webhooks', { url: 'https://example.com/hook', events: ['verification.completed'] });
const pager = await user('pager');
await sql`UPDATE app_users SET account_type = 'personal' WHERE id = ${pager.id}`;
const wait = async (n: number) => {
  // The request log is written after the response.
  for (let i = 0; i < 20; i++) {
    const [r] = await sql`SELECT count(*)::int AS n FROM api_requests WHERE owner_id = ${dev.id}`;
    if (r.n >= n) return;
    await new Promise((f) => setTimeout(f, 150));
  }
};

try {
  await Promise.all([
    t('Developer Free: one key of either kind, no webhooks; accepted reads count, refused ones do not', async () => {
      const made = await key(dev, 'live');
      assert.equal(made.status, 200, JSON.stringify(made.json));
      assert.equal((await key(dev, 'test')).status, 409);
      const h = await hook(dev);
      assert.equal(h.status, 409, JSON.stringify(h.json));
      assert.match(h.json.error, /no webhooks/);
      const api = (path: string) => fetchRaw({ id: dev.id, token: made.json.rawSecret }, 'GET', `/api/v1${path}`);
      assert.equal((await api('/account')).status, 200);
      assert.equal((await api('/verifications?type=nonsense')).status, 400);
      assert.equal((await api('/verifications/ver_000000000000000000000000')).status, 404);
      await wait(3);
      const usage = (await (await api('/usage')).json()) as { data: { quota: { used: number; limit: number }; requests: { total: number } } };
      assert.deepEqual([usage.data.quota.used, usage.data.quota.limit, usage.data.requests.total], [1, 250, 3]);
    }),
    t('Organisation Free: one sandbox key, no live key, no webhooks', async () => {
      const live = await key(org, 'live');
      assert.equal(live.status, 409);
      assert.match(live.json.error, /testing only/);
      assert.equal((await key(org, 'test')).status, 200);
      assert.equal((await key(org, 'test')).status, 409);
      assert.equal((await hook(org)).status, 409);
      const b = (await call(org, 'GET', '/api/billing/overview')).json;
      assert.deepEqual([b.usage.keysUsed, b.usage.keysLimit, b.usage.apiLiveLimit, b.usage.apiTestLimit], [1, 1, 0, 500]);
      assert.deepEqual(b.plans.map((p: { name: string }) => p.name), ['Free', 'Plus', 'Pro', 'Scale']);
    }),
    t('Sentry: sign-in needed, and the 11th message on Personal Free is refused', async () => {
      assert.equal((await call(null, 'POST', '/api/assistant/message', { message: 'Hello' })).status, 401);
      await sql`INSERT INTO usage_counters (subject, period, used) VALUES (${sentrySubject(me.id)}, ${(await usageWindow(me.id)).period}, 10)`;
      const r = await call(me, 'POST', '/api/assistant/message', { message: 'Hello' });
      assert.deepEqual([r.status, r.json.scope, r.json.limit], [429, 'sentry_monthly', 10]);
      const u = (await call(me, 'GET', '/api/data/me/usage')).json;
      assert.deepEqual([u.sentry.remaining, u.limit, u.historyDays], [0, 10, 30]);
      const b = (await call(me, 'GET', '/api/billing/overview')).json;
      assert.equal(b.usage.apiLiveLimit, undefined, 'personal plans show no API figures');
    }),
    t('history: older reports are hidden, kept, and come back on a longer plan', async () => {
      const old = `ver_old${run}`;
      const fresh = `ver_new${run}`;
      for (const [id, days] of [[old, 40], [fresh, 1]] as const) {
        await sql`INSERT INTO verifications (id, reference_id, owner_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload, created_at)
          VALUES (${id}, ${id}, ${reader.id}, 'url', 'Plan test', 5, 'Low Risk', 'SAFE INDICATORS', 'Plan test', '{}'::jsonb, now() - make_interval(days => ${days}::int))`;
      }
      const list = async () => (await call(reader, 'GET', '/api/data/verifications')).json.verifications.map((v: { id: string }) => v.id);
      assert.deepEqual(await list(), [fresh]);
      assert.equal((await call(reader, 'GET', '/api/data/me/usage')).json.hiddenReports, 1);
      await sql`INSERT INTO api_accounts (user_id, plan_id) VALUES (${reader.id}, 'personal_plus')`;
      assert.deepEqual(await list(), [fresh, old]);
    }),
    t('history pages: check 150 opens, nothing is missed or repeated, older risky checks come first', async () => {
      // Rows share a time in groups of 40, so a page ends between rows of the same moment.
      await sql`INSERT INTO verifications (id, reference_id, owner_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload, created_at)
        SELECT 'ver_p' || ${run}::text || lpad(i::text, 3, '0'), 'ref_' || i, ${pager.id}, 'url', 'Page test', CASE WHEN i = 240 THEN 90 ELSE 5 END,
          CASE WHEN i = 240 THEN 'Critical Risk' ELSE 'Low Risk' END, CASE WHEN i = 240 THEN 'HIGH RISK' ELSE 'SAFE INDICATORS' END, 'Page test', '{}'::jsonb,
          now() - make_interval(hours => (i / 40) + 1) - interval '7 microseconds'
        FROM generate_series(1, 250) i`;
      const get = async (path: string, before?: string | null) => (await call(pager, 'GET', `/api/data/${path}${before ? `?before=${encodeURIComponent(before)}` : ''}`)).json;
      const one = await get('verifications');
      assert.equal(one.verifications.length, 101, 'the newest 100 and the older risky one');
      assert.equal(one.verifications.at(-1).riskScore, 90);
      const two = await get('verifications', one.next);
      const three = await get('verifications', two.next);
      assert.deepEqual([two.verifications.length, three.verifications.length, three.next], [100, 50, null]);
      const pages = [...one.verifications.slice(0, 100), ...two.verifications, ...three.verifications].map((v: { id: string }) => v.id);
      assert.equal(new Set(pages).size, 250);
      assert.ok(pages.slice(100).includes(`ver_p${run}150`));
      // A page never leaves the plan's window or the account.
      await sql`UPDATE verifications SET created_at = now() - interval '40 days' WHERE owner_id = ${pager.id} AND id > ${`ver_p${run}200`}`;
      const again = await get('verifications', (await get('verifications')).next);
      assert.deepEqual([again.verifications.length, again.next], [100, null]);
      assert.deepEqual((await call(me, 'GET', `/api/data/verifications?before=${encodeURIComponent(one.next)}`)).json.verifications, []);
      for (const bad of ['nonsense', '2026-13-45T99:99:99.000000Z~x', '1']) {
        assert.equal((await call(pager, 'GET', `/api/data/verifications?before=${bad}`)).status, 400);
        assert.equal((await call(pager, 'GET', `/api/data/agreements?before=${bad}`)).status, 400);
      }
    }),
    t('saved agreements open page by page', async () => {
      await sql`INSERT INTO agreement_analyses (id, owner_id, reference_id, title, document_type, source_kind, risk_score, risk_band, report, created_at)
        SELECT 'agr_' || left(md5(${run}::text || i), 24), ${pager.id}, 'ref_' || i, 'Page test', 'terms', 'text', 5, 'Low Concern', '{}'::jsonb, now() - make_interval(hours => (i / 40) + 1)
        FROM generate_series(1, 130) i`;
      const first = (await call(pager, 'GET', '/api/data/agreements')).json;
      const second = (await call(pager, 'GET', `/api/data/agreements?before=${encodeURIComponent(first.next)}`)).json;
      assert.deepEqual([first.analyses.length, second.analyses.length, second.next], [100, 30, null]);
      assert.equal(new Set([...first.analyses, ...second.analyses].map((a: { id: string }) => a.id)).size, 130);
    }),
    t('public price list has no unlimited plan and no API limits on personal plans', async () => {
      const { plans } = (await call(null, 'GET', '/api/public-plans')).json as { plans: Array<Record<string, unknown>> };
      assert.equal(plans.length, 11);
      assert.ok(plans.every((p) => !/unlimited/i.test(`${p.name} ${p.description}`) && p.sentryMonthlyMessages !== null));
      assert.ok(plans.filter((p) => p.audience === 'personal').every((p) => p.maxKeys === undefined));
    }),
  ]);
} finally {
  await sql`DELETE FROM usage_counters WHERE subject = ${sentrySubject(me.id)}`;
  await finish();
}
