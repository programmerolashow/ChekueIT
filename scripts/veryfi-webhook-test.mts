/**
 * Veryfi webhook (npm run test:veryfi-webhook). Uses the database in .env and
 * removes only what it adds. The signing secret here is made up.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fetchRaw, finish, sql, t } from './lib/worker-harness.mts';

const SECRET = 'test-client-secret';
process.env.VERYFI_CLIENT_SECRET_KEY = SECRET;
const { pendingSubscriptionSecrets, pythonRepr, seal, unseal } = await import('../src/server/docintel/veryfiWebhook.ts');

const KEY = 'veryfi.webhook_pending';
const [before] = await sql`SELECT value FROM system_settings WHERE key = ${KEY}`;
// 19 digits: far above any real Veryfi document id.
const id = `9${Date.now()}${crypto.randomInt(10000, 99999)}`;
const sign = (message: string, secret = SECRET) => crypto.createHmac('sha256', secret).update(message).digest('base64');

const worker = (await import('../src/worker/index.ts')).default;
const post = async (body: unknown, signature?: string) => {
  const res = await (worker.fetch as unknown as (r: Request, e: unknown, c: unknown) => Promise<Response>)(
    new Request('http://localhost/api/webhooks/veryfi', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(signature ? { 'x-veryfi-signature': signature } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }), {}, { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} });
  return { status: res.status, text: await res.text() };
};
const rows = () => sql`SELECT event_type, outcome FROM billing_events WHERE provider = 'veryfi' AND reference = ${id} ORDER BY event_type`;

await t('the address opens without signing in', async () => {
  assert.equal((await fetchRaw(null, 'GET', '/api/webhooks/veryfi')).status, 200);
});
await t('data is written the way Python prints it', async () => {
  assert.equal(pythonRepr({ id: 123456789, created: '2021-10-20 15:27:26' }), "{'id': 123456789, 'created': '2021-10-20 15:27:26'}");
  assert.equal(pythonRepr({ a: null, b: true, c: [1, "it's", 'x\ny'], d: {} }), `{'a': None, 'b': True, 'c': [1, "it's", 'x\\ny'], 'd': {}}`);
});
await t('subscription: 200 at once, secret kept encrypted and never returned', async () => {
  const secret = `sub-${crypto.randomUUID()}`;
  const r = await post({ event: 'subscription', data: { secret, created: '2023-05-15 00:00:00' } });
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(secret));
  const [row] = await sql`SELECT value::text AS v FROM system_settings WHERE key = ${KEY}`;
  assert.ok(!String(row.v).includes(secret));
  assert.equal((await pendingSubscriptionSecrets(SECRET))[0].secret, secret);
  assert.equal((await pendingSubscriptionSecrets('another-secret')).length, 0);
  assert.equal((await rows()).length, 0); // no document handling
});
await t('subscription without a secret is refused', async () => {
  assert.equal((await post({ event: 'subscription', data: {} })).status, 400);
  assert.equal((await post({ event: 'subscription', data: { secret: 'x'.repeat(501) } })).status, 400);
});
await t('a changed or missing signature is refused and records nothing', async () => {
  const data = { id: Number(id.slice(0, 15)), created: '2026-12-25 10:00:00' };
  const body = { event: 'document.created', data };
  assert.equal((await post(body)).status, 401);
  assert.equal((await post(body, 'not base64!')).status, 401);
  assert.equal((await post(body, sign(pythonRepr(data), 'wrong'))).status, 401);
  assert.equal((await post({ ...body, data: { ...data, id: 5 } }, sign(pythonRepr(data)))).status, 401);
  assert.equal((await rows()).length, 0);
});
await t('a signed document.created is recorded once', async () => {
  const data = { id, created: '2026-12-25 10:00:00' };
  const body = { event: 'document.created', data };
  const first = await post(body, sign(pythonRepr(data)));
  assert.deepEqual([first.status, JSON.parse(first.text)], [200, { ok: true }]);
  const again = await post(body, sign(pythonRepr(data)));
  assert.deepEqual([again.status, JSON.parse(again.text)], [200, { ok: true, duplicate: true }]);
  assert.deepEqual((await rows()).map((r) => [r.event_type, r.outcome]), [['document.created', 'processed']]);
});
await t('document.failed is recorded; a signature over the raw body also works', async () => {
  const raw = JSON.stringify({ event: 'document.failed', data: { id } });
  assert.equal((await post(raw, sign(raw))).status, 200);
  assert.deepEqual((await rows()).map((r) => r.outcome), ['processed', 'failed']);
});
await t('unknown signed events are accepted and ignored; bad bodies are refused', async () => {
  const data = { id };
  assert.deepEqual(JSON.parse((await post({ event: 'document.other', data }, sign(pythonRepr(data)))).text), { ok: true, ignored: true });
  assert.equal((await post('{nope')).status, 400);
  assert.equal((await post('null')).status, 400);
  assert.equal((await post({ event: 'document.created' })).status, 400);
  assert.equal((await post('x'.repeat(100_001))).status, 413);
  assert.equal((await rows()).length, 2);
});
await t('encryption detects changes; no client secret means 503', async () => {
  const s = Buffer.from(seal('hello', SECRET), 'base64');
  s[14] ^= 1;
  assert.throws(() => unseal(s.toString('base64'), SECRET));
  delete process.env.VERYFI_CLIENT_SECRET_KEY;
  assert.equal((await post({ event: 'subscription', data: { secret: 'abc' } })).status, 503);
});

await sql`DELETE FROM billing_events WHERE provider = 'veryfi' AND reference = ${id}`;
if (before) await sql`UPDATE system_settings SET value = ${JSON.stringify(before.value)}::jsonb WHERE key = ${KEY}`;
else await sql`DELETE FROM system_settings WHERE key = ${KEY}`;
await finish();
