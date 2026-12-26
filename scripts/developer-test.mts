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
const [dev, other, plain] = await Promise.all([user('dev'), user('other'), user('plain')]);
await sql`UPDATE app_users SET developer_enabled = true WHERE id = ANY(${[dev.id, other.id]})`;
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
} finally {
  await sql`DELETE FROM email_log WHERE to_email LIKE ${`test-%-${run}@example.com`}`;
  await sql`DELETE FROM api_requests WHERE id = ANY(${[req, bad]})`;
  await sql`DELETE FROM audit_logs WHERE target_id = ${hook}`;
}
await finish();
