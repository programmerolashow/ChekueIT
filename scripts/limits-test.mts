/**
 * Limits and payment events when many things happen at once, through the real
 * Worker with throwaway accounts. No payment company or AI is called.
 *   npm run test:limits
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, tidy, user } from './lib/worker-harness.mts';

const { setBillingProvidersForTests } = await import('../src/server/billing/providers.ts');
const { settleByReference } = await import('../src/server/billing/service.ts');
const { guestSubject } = await import('../src/server/usage.ts');
const { validateUrlForSsrf } = await import('../src/server/ssrf.ts');

const [dev, quick, payer, boss] = await Promise.all([user('dev'), user('quick'), user('payer'), user('boss')]);
await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id IN (${dev.id}, ${quick.id})`;
await makeAdmin(boss, 'SUPER_ADMIN');
const keyOf = async (u: typeof dev) => (await call(u, 'POST', '/api/data/api-keys', { name: 'Limits test', environment: 'live' })).json.rawSecret as string;
const [key, quickKey] = await Promise.all([keyOf(dev), keyOf(quick)]);
const api = (token: string, method: string, path: string, body?: unknown) => fetchRaw({ id: '', token }, method, `/api/v1${path}`, body);
const settled = async (count: () => Promise<number>, want: number) => {
  for (let i = 0; i < 25 && (await count()) !== want; i++) await new Promise((r) => setTimeout(r, 200));
  return count();
};
const told = async (like: string) => Number((await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${boss.id} AND dedupe_key LIKE ${like}`)[0].n);

await t('several requests at once cannot pass the limit on keys and webhooks', async () => {
  const rush = await user('rush');
  await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ${rush.id}`;
  await sql`INSERT INTO api_accounts (user_id, plan_id) VALUES (${rush.id}, 'developer_plus')`;
  const [plan] = await sql`SELECT max_keys, max_webhooks FROM api_plans WHERE id = 'developer_plus'`;
  const many = async (path: string, body: unknown) => (await Promise.all(Array.from({ length: 8 }, () => call(rush, 'POST', path, body)))).map((r) => r.status);
  const keys = await many('/api/data/api-keys', { name: 'Rush', environment: 'test' });
  const hooks = await many('/api/data/developer/webhooks', { url: 'https://example.com/hook', events: ['verification.completed'] });
  assert.deepEqual([...new Set([...keys, ...hooks])].sort(), [200, 409]);
  const [n] = await sql`SELECT (SELECT count(*)::int FROM api_keys WHERE owner_id = ${rush.id}) AS keys, (SELECT count(*)::int FROM webhook_endpoints WHERE owner_id = ${rush.id}) AS hooks`;
  assert.deepEqual([n!.keys, n!.hooks], [plan!.max_keys, plan!.max_webhooks]);
  // A full account can still replace a key.
  const [first] = await sql`SELECT id FROM api_keys WHERE owner_id = ${rush.id} LIMIT 1`;
  assert.equal((await call(rush, 'POST', `/api/data/api-keys/${first!.id}/rotate`)).status, 200);
});
await t('the last place in a team goes to one person', async () => {
  const [owner, ada, ben] = await Promise.all([user('teamowner'), user('teamada'), user('teamben')]);
  const org = `org_lim${run}`;
  await sql`INSERT INTO organizations (id, name, official_domain, sector, owner_id, verification_status) VALUES (${org}, 'Limits Team', 'limits.example', 'Education', ${owner.id}, 'pending')`;
  try {
    await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${owner.id}, ${`test-teamowner-${run}@example.com`}, 'owner')`;
    // The free plan has two places: the owner and one more.
    const sent = await Promise.all(Array.from({ length: 5 }, (_, i) => call(owner, 'POST', `/api/data/org/${org}/invites`, { email: `guest${i}-${run}@example.com`, role: 'viewer' })));
    assert.deepEqual(sent.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
    await sql`DELETE FROM organization_invites WHERE org_id = ${org}`;
    const invites = [ada, ben].map((u, i) => ({ u, id: `inv_${crypto.randomBytes(8).toString('hex')}`, email: `test-${i ? 'teamben' : 'teamada'}-${run}@example.com` }));
    for (const v of invites) await sql`INSERT INTO organization_invites (id, org_id, email, member_role, invited_by) VALUES (${v.id}, ${org}, ${v.email}, 'viewer', ${owner.id})`;
    const joined = await Promise.all(invites.map((v) => call(v.u, 'POST', `/api/data/org/invites/${v.id}/accept`)));
    assert.deepEqual(joined.map((r) => r.status).sort(), [200, 409]);
    assert.equal(joined.find((r) => r.status === 409)!.json.code, 'plan_limit');
    assert.equal((await sql`SELECT 1 FROM organization_invites WHERE org_id = ${org} AND status = 'pending'`).length, 1, 'the other invitation is not used up');
  } finally {
    await sql`DELETE FROM audit_logs WHERE org_id = ${org}`;
    await sql`DELETE FROM organizations WHERE id = ${org}`;
  }
});

await t('a key used from a new country is told to its owner, once', async () => {
  const roam = await user('roam');
  await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ${roam.id}`;
  const made = (await call(roam, 'POST', '/api/data/api-keys', { name: 'Roaming', environment: 'test' })).json;
  const from = async (country: string, ip: string) => assert.equal((await fetchRaw({ id: '', token: made.rawSecret }, 'GET', '/api/v1/usage', undefined, { 'cf-ipcountry': country, 'cf-connecting-ip': ip })).status, 200);
  const places = async () => Number((await sql`SELECT COALESCE(sum(requests), 0)::int AS n FROM api_key_places WHERE key_id = ${made.record.id}`)[0].n);
  const warned = async () => (await sql`SELECT body FROM notifications WHERE user_id = ${roam.id} AND dedupe_key LIKE ${`dev_key_place:${made.record.id}:%`}`).map((r) => String(r.body));
  await from('NG', '203.0.113.1');
  assert.equal(await settled(places, 1), 1);
  await from('NG', '203.0.113.2'); // another address at home is nothing new
  await from('XX', '203.0.113.3'); // unknown
  assert.equal(await settled(places, 2), 2);
  assert.deepEqual(await warned(), []);
  await from('BR', '198.51.100.7');
  assert.equal(await settled(async () => (await warned()).length, 1), 1);
  assert.match((await warned())[0]!, /Roaming .* was used from Brazil for the first time/);
  await from('BR', '198.51.100.8');
  assert.equal(await settled(places, 4), 4);
  assert.equal((await warned()).length, 1, 'told once');
  const { keys } = (await call(roam, 'GET', '/api/data/api-keys')).json;
  assert.deepEqual(keys[0].places.map((p: { country: string; lastIp: string }) => [p.country, p.lastIp]), [['BR', '198.51.100.8'], ['NG', '203.0.113.2']]);
});

/* A made-up payment company: it accepts every signature and says what we tell it to. */
let answer: Record<string, unknown> | null = null;
let slow: Promise<void> | null = null;
const company = {
  id: 'paystack', name: 'Paystack', isConfigured: () => true, verifyWebhook: () => true,
  verify: async () => {
    await slow;
    return answer;
  },
};
setBillingProvidersForTests({ paystack: company } as never);
const pay = async (label: string) => {
  const reference = `chk_lim_${label}_${run}`;
  await sql`INSERT INTO payments (id, user_id, reference, provider, purpose, plan_id, billing_interval, price_kobo, credit_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, initiated_by, currency)
    SELECT ${`pay_${crypto.randomBytes(12).toString('hex')}`}, ${payer.id}, ${reference}, 'paystack', 'new', id, 'monthly', 100000, 0, 100000, 7.5, 7500, 107500, 'user', 'NGN'
    FROM api_plans WHERE audience = 'personal' AND NOT is_default ORDER BY id LIMIT 1`;
  return reference;
};
const event = (type: string, data: Record<string, unknown>) => fetchRaw(null, 'POST', '/api/webhooks/paystack', { event: type, data }, { 'x-paystack-signature': 'x' });
const good = (reference: string, amountKobo = 107500) => ({ reference, status: 'success', amountKobo, currency: 'NGN', channel: 'card', gatewayResponse: 'Approved', paidAtIso: null, customerCode: null, authorization: null });

try {
  await Promise.all([
    t('API quota: with two checks left, eight at once get exactly two', async () => {
      const [plan] = await sql`SELECT live_monthly_quota AS q FROM api_plans WHERE id = effective_plan_id(${dev.id})`;
      await sql`INSERT INTO api_requests (id, owner_id, environment, method, endpoint, status_code, duration_ms, billable, created_at)
        SELECT ${`req_lim_${run}_`} || g, ${dev.id}, 'live', 'POST', '/v1/verify/qr', 200, 1, true, now() - interval '3 minutes' FROM generate_series(1, ${Number(plan.q) - 2}::int) g`;
      // Refused input gives its unit back.
      assert.equal((await api(key, 'POST', '/verify/qr', {})).status, 400);
      const used = async () => Number((await sql`SELECT count(*)::int AS n FROM api_requests WHERE owner_id = ${dev.id} AND billable`)[0].n);
      assert.equal(await settled(used, Number(plan.q) - 2), Number(plan.q) - 2);
      const codes = (await Promise.all(Array.from({ length: 8 }, (_, i) => api(key, 'POST', '/verify/qr', { content: `plain words ${i}`, payload: `plain words ${i}` })))).map((r) => r.status);
      assert.deepEqual([codes.filter((s) => s === 200).length, codes.filter((s) => s === 429).length], [2, 6], codes.join());
      assert.equal(await settled(used, Number(plan.q)), Number(plan.q));
    }),
    t('API rate: requests at the same moment cannot slip under the limit', async () => {
      const [plan] = await sql`SELECT rate_per_minute AS r FROM api_plans WHERE id = effective_plan_id(${quick.id})`;
      const [k] = await sql`SELECT id FROM api_keys WHERE owner_id = ${quick.id}`;
      await sql`INSERT INTO api_requests (id, key_id, owner_id, environment, method, endpoint, status_code, duration_ms)
        SELECT ${`req_rate_${run}_`} || g, ${k.id}, ${quick.id}, 'live', 'GET', '/v1/account', 200, 1 FROM generate_series(1, ${Number(plan.r) - 3}::int) g`;
      const codes = (await Promise.all(Array.from({ length: 8 }, () => api(quickKey, 'GET', '/account')))).map((r) => r.status);
      assert.equal(codes.filter((s) => s === 200).length, 3, codes.join());
    }),
    t('an event being worked on is not answered "ok", and a cut-off one is taken over', async () => {
      const reference = await pay('cut');
      answer = good(reference);
      const id = `evt${run}cut`;
      await sql`INSERT INTO billing_events (provider, event_key, event_type, reference) VALUES ('paystack', ${`charge.success:${id}:success`}, 'charge.success', ${reference})`;
      assert.equal((await event('charge.success', { id, reference, status: 'success' })).status, 503);
      await sql`UPDATE billing_events SET received_at = now() - interval '3 minutes' WHERE provider = 'paystack' AND event_key = ${`charge.success:${id}:success`}`;
      assert.deepEqual(await (await event('charge.success', { id, reference, status: 'success' })).json(), { ok: true });
      assert.equal((await sql`SELECT status FROM payments WHERE reference = ${reference}`)[0].status, 'success');
      assert.deepEqual(await (await event('charge.success', { id, reference, status: 'success' })).json(), { ok: true, duplicate: true });

      // The wrong amount activates nothing, and the owner hears about it once.
      const wrong = await pay('wrong');
      answer = good(wrong, 100);
      assert.equal(await settleByReference(wrong), 'mismatch');
      assert.equal(await settleByReference(wrong), 'mismatch');
      assert.equal(await told(`payment_mismatch:${wrong}:%`), 1);
    }),
    t('disputes and failed refunds reach the owner, once', async () => {
      const reference = `chk_dispute_${run}`;
      for (let i = 0; i < 2; i++) assert.equal((await event('charge.dispute.create', { id: `d${run}`, status: 'awaiting', transaction: { reference } })).status, 200);
      assert.equal((await event('refund.failed', { id: `r${run}`, status: 'failed', transaction_reference: reference })).status, 200);
      assert.equal(await told(`chargeback:%d${run}%`), 1);
      assert.equal(await told(`refund_failed:%r${run}%`), 1);
    }),
    t('revoking sessions also disconnects Browser Guard', async () => {
      await sql`INSERT INTO extension_devices (id, user_id, device_name, token_hash) VALUES (${`ext_${crypto.randomBytes(10).toString('hex')}`}, ${payer.id}, 'Test', ${crypto.randomBytes(32).toString('hex')})`;
      const r = await call(boss, 'POST', `/api/admin/users/${payer.id}/sessions/revoke`, { reason: 'Automated test' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal((await sql`SELECT 1 FROM extension_devices WHERE user_id = ${payer.id} AND revoked_at IS NULL`).length, 0);
    }),
    t('one IPv6 network is one visitor; different networks and IPv4 addresses are not', async () => {
      const s = (ip: string) => guestSubject(ip, 'salt');
      assert.equal(s('2001:db8:1:2::1'), s('2001:0db8:1:2:aaaa:bbbb:cccc:dddd'));
      assert.notEqual(s('2001:db8:1:2::1'), s('2001:db8:1:3::1'));
      assert.notEqual(s('198.51.100.1'), s('198.51.100.2'));
    }),
    t('"localhost." with a final dot is refused by name', async () => {
      const r = await validateUrlForSsrf('http://localhost./');
      assert.match(String(r.blockedReason), /restricted local/);
    }),
  ]);
} finally {
  await tidy(async () => {
    await sql`DELETE FROM billing_events WHERE event_key LIKE ${`%${run}%`}`;
    await sql`DELETE FROM invoices WHERE user_id = ${payer.id}`;
    await sql`DELETE FROM payments WHERE user_id = ${payer.id}`;
    await sql`DELETE FROM api_requests WHERE owner_id IN (${dev.id}, ${quick.id})`;
  });
  await finish();
}
