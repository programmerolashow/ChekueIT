/**
 * Developer dashboard details and alerts, through the real routes with
 * throwaway accounts (npm run test:developer). Uses the database in .env.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, finish, run, sql, t, user, type User } from './lib/worker-harness.mts';

// Loaded after the harness: the auth settings are read when server modules load.
const { alertDeliveryFailed, alertQuota, quotaLevel } = await import('../src/server/developerAlerts.ts');

delete process.env.RESEND_API_KEY; // never email from a test

const eq: typeof assert.equal = assert.equal;
const hex = () => crypto.randomBytes(12).toString('hex');
const [dev, other, plain, fresh] = await Promise.all([user('dev'), user('other'), user('plain'), user('fresh')]);
await sql`UPDATE app_users SET developer_enabled = true WHERE id = ANY(${[dev.id, other.id, fresh.id]})`;
const [req, bad, ver, hook, evt] = [`req_${run}a`, `req_${run}b`, `ver_${hex()}`, `whk_${hex()}`, `evt_${hex()}`];
await sql`INSERT INTO api_requests (id, owner_id, environment, method, endpoint, status_code, error_code, duration_ms, billable, verification_id) VALUES
  (${req}, ${dev.id}, 'test', 'POST', '/v1/verify/url', 200, NULL, 812, true, ${ver}),
  (${bad}, ${dev.id}, 'test', 'POST', '/v1/verify/url', 429, 'RATE_LIMIT_EXCEEDED', 9, false, NULL)`;
await sql`INSERT INTO api_verifications (id, key_id, owner_id, environment, type, status, input_summary, result, metadata) VALUES
  (${ver}, 'key_gone', ${dev.id}, 'test', 'url', 'completed', '{"url":"https://example.com"}', '{"verdict":"high_risk","risk_score":91}', '{"order":"A-77"}')`;
await sql`INSERT INTO webhook_endpoints (id, owner_id, environment, url, events, secret_encrypted, secret_prefix) VALUES (${hook}, ${dev.id}, 'test', 'https://example.com/hook', ${['verification.completed']}, 'v1.x.y', 'whsec_old')`;
await sql`INSERT INTO webhook_deliveries (id, endpoint_id, owner_id, event, payload, status, attempts, last_status_code, last_error) VALUES (${evt}, ${hook}, ${dev.id}, 'verification.completed', '{"hello":"world"}', 'failed', 7, 500, 'Endpoint answered HTTP 500.')`;

const get = async (u: User | null, path: string, want = 200) => {
  const r = await call(u, 'GET', `/api/data/developer${path}`);
  eq(r.status, want, `${path}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};

try {
  await t('only signed-in developers, and only their own rows', async () => {
    const paths = [`/requests/${req}`, `/verifications/${ver}`, `/webhooks/${hook}`, `/deliveries/${evt}`];
    await Promise.all(paths.flatMap((p) => [get(other, p, 404), get(plain, p, 403), get(null, p, 401)]));
    eq((await get(other, '/requests')).requests.length, 0);
    eq((await get(other, '/verifications')).verifications.length, 0);
    eq((await call(other, 'PATCH', `/api/data/developer/webhooks/${hook}`, { url: 'https://example.com', events: ['verification.completed'] })).status, 404);
    eq((await call(other, 'POST', `/api/data/developer/webhooks/${hook}/roll-secret`)).status, 404);
  });
  await t('request log: filters, search, details with the linked check', async () => {
    eq((await get(dev, '/requests')).requests.length, 2);
    eq((await get(dev, '/requests?environment=live')).requests.length, 0);
    assert.deepEqual((await get(dev, '/requests?result=errors')).requests.map((r: any) => r.id), [bad]);
    assert.deepEqual((await get(dev, '/requests?q=rate_limit_exceeded')).requests.map((r: any) => r.id), [bad]);
    assert.deepEqual((await get(dev, `/requests?q=${ver}`)).requests.map((r: any) => r.id), [req]);
    const d = await get(dev, `/requests/${req}`);
    assert.deepEqual([d.request.durationMs, d.verification.id, d.verification.verdict], [812, ver, 'high_risk']);
  });
  await t('verifications: filters, metadata search, full result', async () => {
    eq((await get(dev, '/verifications?q=A-77')).verifications.length, 1);
    eq((await get(dev, '/verifications?type=qr')).verifications.length, 0);
    eq((await get(dev, '/verifications?status=completed&type=url')).verifications[0].riskScore, 91);
    const d = await get(dev, `/verifications/${ver}`);
    assert.deepEqual([d.verification.result.risk_score, d.verification.metadata.order, d.requests[0].id], [91, 'A-77', req]);
  });
  await t('webhook: details, payload, edit, new secret', async () => {
    const d = await get(dev, `/webhooks/${hook}`);
    assert.deepEqual([d.deliveries.length, d.deliveries[0].lastStatusCode], [1, 500]);
    assert.ok(!JSON.stringify(d).includes('v1.x.y'), 'encrypted secret must not leave the server');
    assert.deepEqual((await get(dev, `/deliveries/${evt}`)).payload, { hello: 'world' });
    const edit = (b: object) => call(dev, 'PATCH', `/api/data/developer/webhooks/${hook}`, b);
    eq((await edit({ url: 'http://example.com', events: ['verification.completed'] })).status, 400);
    eq((await edit({ url: 'https://127.0.0.1/x', events: ['verification.completed'] })).status, 400);
    eq((await edit({ url: 'https://example.com/new', events: [] })).status, 400);
    const ok = await edit({ url: 'https://example.com/new', events: ['url.high_risk'], description: 'Main' });
    assert.deepEqual([ok.status, ok.json.endpoint.url, ok.json.endpoint.events[0], ok.json.endpoint.description], [200, 'https://example.com/new', 'url.high_risk', 'Main']);
    const rolled = await call(dev, 'POST', `/api/data/developer/webhooks/${hook}/roll-secret`);
    assert.ok(rolled.json.secret.startsWith('whsec_') && rolled.json.endpoint.secretPrefix === rolled.json.secret.slice(0, 12));
  });
  await t('alerts: thresholds, once each, and off means off', async () => {
    assert.deepEqual([quotaLevel(49, 100), quotaLevel(50, 100), quotaLevel(80, 100), quotaLevel(100, 100), quotaLevel(0, 0)], [null, 50, 80, 100, null]);
    const count = async () => Number((await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${dev.id}`)[0].n);
    const resets = new Date('2027-01-01T00:00:00Z');
    await alertQuota(dev.id, 'test', 49, 100, resets);
    eq(await count(), 0);
    await alertQuota(dev.id, 'test', 80, 100, resets);
    await alertQuota(dev.id, 'test', 81, 100, resets);
    eq(await count(), 1);
    await alertQuota(dev.id, 'test', 100, 100, resets);
    eq(await count(), 2);
    assert.deepEqual((await get(dev, '/alerts')).alerts, { quotaApp: true, quotaEmail: false, webhookApp: true, webhookEmail: false });
    eq((await call(dev, 'PUT', '/api/data/developer/alerts', { quotaApp: 'yes' })).status, 400);
    eq((await call(dev, 'PUT', '/api/data/developer/alerts', { quotaApp: true, quotaEmail: false, webhookApp: false, webhookEmail: false })).status, 200);
    await alertDeliveryFailed(dev.id, hook, 'https://example.com/new', 'url.high_risk', 7);
    eq(await count(), 2);
    await call(dev, 'PUT', '/api/data/developer/alerts', { quotaApp: true, quotaEmail: false, webhookApp: true, webhookEmail: true });
    await alertDeliveryFailed(dev.id, hook, 'https://example.com/new', 'url.high_risk', 7);
    await alertDeliveryFailed(dev.id, hook, 'https://example.com/new', 'url.high_risk', 7);
    eq(await count(), 3);
    eq((await sql`SELECT 1 FROM email_log WHERE user_id = ${dev.id} AND kind = 'developer_alert'`).length, 1);
  });
  await t('getting started shows what really happened; a key needs the API terms', async () => {
    const steps = async () => (await get(fresh, '/checklist')).steps;
    const keys = (b: object) => call(fresh, 'POST', '/api/data/api-keys', { name: 'First', environment: 'test', ...b });
    await sql`DELETE FROM api_terms_acceptances WHERE user_id = ${fresh.id}`;
    assert.deepEqual(await steps(), { identity: true, profile: false, terms: false, key: false, request: false, webhook: false, live: false });
    const refused = await keys({});
    assert.deepEqual([refused.status, refused.json.code], [409, 'api_terms']);
    eq((await keys({ acceptTerms: 'yes' })).status, 409);
    const made = await keys({ acceptTerms: true, description: 'Payments server' });
    assert.deepEqual([made.status, made.json.record.description], [200, 'Payments server']);
    assert.notEqual((await keys({})).json.code, 'api_terms'); // accepted once is enough (the free plan allows one key)
    assert.deepEqual(await steps(), { identity: true, profile: false, terms: true, key: true, request: false, webhook: false, live: false });
    eq((await get(dev, '/checklist')).steps.request, true);

    const id = made.json.record.id;
    eq((await call(other, 'PATCH', `/api/data/api-keys/${id}`, { name: 'Mine now' })).status, 404);
    eq((await call(fresh, 'PATCH', `/api/data/api-keys/${id}`, { name: 'x' })).status, 400);
    const renamed = (await call(fresh, 'PATCH', `/api/data/api-keys/${id}`, { name: 'Shop', description: 'Checkout' })).json.record;
    assert.deepEqual([renamed.name, renamed.description, renamed.scopes.length], ['Shop', 'Checkout', made.json.record.scopes.length]);
    const rotated = (await call(fresh, 'POST', `/api/data/api-keys/${id}/rotate`)).json.record;
    assert.deepEqual([rotated.name, rotated.description], ['Shop', 'Checkout']);
  });
  await t('usage: percentiles, limits and filters, for the owner only', async () => {
    const [k1, k2] = [`key_${hex()}`, `key_${hex()}`];
    for (const k of [k1, k2]) await sql`INSERT INTO api_keys (id, owner_id, name, key_prefix, key_hash, environment, scopes, created_by) VALUES (${k}, ${fresh.id}, ${k === k1 ? 'One' : 'Two'}, 'chk_live_x', ${crypto.createHash('sha256').update(k).digest('hex')}, 'live', ${['usage:read']}, ${fresh.id})`;
    // 1 to 100 ms on 10 March, late in the day (UTC); one refused request on 11 March with the other key.
    await sql`INSERT INTO api_requests (id, key_id, owner_id, environment, method, endpoint, status_code, duration_ms, billable, created_at)
      SELECT ${`req_${run}p`} || n, ${k1}, ${fresh.id}, 'live', 'GET', '/v1/usage', 200, n, true, '2026-03-10T23:30:00Z' FROM generate_series(1, 100) n`;
    await sql`INSERT INTO api_requests (id, key_id, owner_id, environment, method, endpoint, status_code, error_code, duration_ms, billable, created_at)
      VALUES (${`req_${run}q`}, ${k2}, ${fresh.id}, 'live', 'POST', '/v1/verify/url', 429, 'RATE_LIMIT_EXCEEDED', 5, false, '2026-03-11T00:10:00Z')`;
    const at = (q: string, u = fresh) => get(u, `/analytics?environment=live&from=2026-03-09&to=2026-03-11${q}`);
    const all = await at('');
    assert.deepEqual([all.totals.requests, all.totals.failed, all.totals.limited], [101, 1, 1]);
    assert.deepEqual(all.daily, [{ day: '2026-03-09', requests: 0, failed: 0 }, { day: '2026-03-10', requests: 100, failed: 0 }, { day: '2026-03-11', requests: 1, failed: 1 }]);
    const one = await at(`&key=${k1}`);
    assert.deepEqual([one.totals.p50, one.totals.p95, one.totals.p99], [50, 95, 99]);
    assert.deepEqual([one.byKey.length, one.byKey[0].name], [1, 'One']);
    assert.deepEqual([(await at('&result=limited')).totals.requests, (await at('&endpoint=/v1/usage')).totals.requests], [1, 100]);
    assert.deepEqual((await at('&result=errors')).errors, [{ code: 'RATE_LIMIT_EXCEEDED', n: 1 }]);
    assert.deepEqual((await at(`&key=${k1}`)).endpoints, ['/v1/usage', '/v1/verify/url']);
    eq((await at('', other)).totals.requests, 0);
    eq((await at(`&key=${k1}`, other)).totals.requests, 0);
    for (const bad of ['from=2026-02-30&to=2026-03-02', 'from=2026-03-02&to=2026-03-01', 'from=2026-01-01&to=2026-12-31', 'from=x']) await get(fresh, `/analytics?${bad}`, 400);
    const log = async (q: string) => (await get(fresh, `/requests?environment=live&${q}`)).requests.length;
    assert.deepEqual([await log(`key=${k2}`), await log('endpoint=/v1/verify/url'), await log('from=2026-03-11&to=2026-03-11'), await log('to=2026-03-09')], [1, 1, 1, 0]);
    await get(fresh, '/requests?from=2026-02-30', 400);
  });
  await t('webhook: every attempt is kept, and a replaced secret works for one more day', async () => {
    const { deliver, encryptSecret, signPayload } = await import('../src/server/webhooks.ts');
    const first = 'whsec_first';
    const real = globalThis.fetch;
    const sent: Array<{ header: string; body: string }> = [];
    let answer = 500;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== 'https://example.com/new') return real(input, init);
      sent.push({ header: new Headers(init?.headers).get('chekueit-signature')!, body: String(init?.body) });
      return new Response(null, { status: answer });
    }) as typeof fetch;
    const send = async () => {
      await sql`UPDATE webhook_deliveries SET status = 'pending', next_attempt_at = now() WHERE id = ${evt}`;
      await deliver(evt);
      const { header, body } = sent.at(-1)!;
      const time = Number(/^t=(\d+)/.exec(header)![1]);
      const signatures = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
      return { signatures, by: (secret: string) => signPayload(secret, time, body) };
    };
    const roll = async (body?: object) => (await call(dev, 'POST', `/api/data/developer/webhooks/${hook}/roll-secret`, body)).json;
    try {
      await sql`UPDATE webhook_endpoints SET status = 'active', url = 'https://example.com/new', secret_encrypted = ${encryptSecret(first)}, previous_secret_encrypted = NULL, previous_secret_expires_at = NULL WHERE id = ${hook}`;
      await sql`UPDATE webhook_deliveries SET attempts = 0 WHERE id = ${evt}`;
      const a = await send();
      assert.deepEqual(a.signatures, [a.by(first)]);
      const next = await roll({ overlap: true });
      assert.ok(new Date(next.endpoint.oldSecretUntilIso).getTime() > Date.now() + 23 * 3600_000);
      answer = 200;
      const b = await send();
      assert.deepEqual(b.signatures, [b.by(next.secret), b.by(first)]);
      await sql`UPDATE webhook_endpoints SET previous_secret_expires_at = now() - interval '1 minute' WHERE id = ${hook}`;
      const c = await send();
      assert.deepEqual(c.signatures, [c.by(next.secret)]);
      const last = await roll();
      eq(last.endpoint.oldSecretUntilIso, null);
      const d = await send();
      assert.deepEqual(d.signatures, [d.by(last.secret)]);
      const seen = await get(dev, `/deliveries/${evt}`);
      assert.deepEqual(seen.attempts.map((x: any) => [x.attempt, x.statusCode]), [[4, 200], [3, 200], [2, 200], [1, 500]]);
      assert.match(seen.attempts[3].error, /HTTP 500/);
      assert.ok(!JSON.stringify(await get(dev, `/webhooks/${hook}`)).includes('v1.'), 'no stored secret may leave the server');
    } finally {
      globalThis.fetch = real;
    }
  });
} finally {
  await sql`DELETE FROM email_log WHERE to_email LIKE ${`test-%-${run}@example.com`}`;
  await sql`DELETE FROM api_requests WHERE id LIKE ${`req_${run}%`}`;
  await sql`DELETE FROM audit_logs WHERE target_id = ${hook} OR actor_id = ${fresh.id}`;
}
await finish();
