/**
 * One event reaches a developer's endpoint once, even when the first attempt
 * and the every-minute job run together (development database only).
 *   npm run test:webhooks
 */
import assert from 'node:assert/strict';
import { finish, run, sql, t, tidy, user } from './lib/worker-harness.mts';
import { deliver, encryptSecret } from '../src/server/webhooks.ts';

const dev = await user('hooks');
const hook = `whk_${run.repeat(3)}`;
const url = `https://example.com/hook-${run}`;
let sent = 0;
let cancelled = 0;
let answer = 200;
const real = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  if (String(input?.url ?? input) !== url) return real(input, init);
  sent++;
  await new Promise((r) => setTimeout(r, 300));
  return new Response(new ReadableStream({ cancel: () => void cancelled++ }), { status: answer });
}) as typeof fetch;
const event = async (id: string) => {
  await sql`INSERT INTO webhook_deliveries (id, endpoint_id, owner_id, event, payload, status, next_attempt_at) VALUES (${id}, ${hook}, ${dev.id}, 'verification.completed', '{"type":"verification.completed"}', 'pending', now())`;
  return id;
};
const row = async (id: string) => (await sql`SELECT status, attempts, next_attempt_at > now() AS later FROM webhook_deliveries WHERE id = ${id}`)[0];

try {
  await sql`INSERT INTO webhook_endpoints (id, owner_id, environment, url, events, secret_encrypted, secret_prefix) VALUES (${hook}, ${dev.id}, 'test', ${url}, ${['verification.completed']}, ${encryptSecret('whsec_test')}, 'whsec_test')`;
  await t('three senders at once deliver the event once', async () => {
    const id = await event(`evt_a${run.repeat(3).slice(1)}`);
    await Promise.all([1, 2, 3].map(() => deliver(id)));
    assert.equal(sent, 1);
    assert.equal(cancelled, 1, 'the answer body is dropped, not left open');
    const r = await row(id);
    assert.deepEqual([r.status, r.attempts], ['succeeded', 1]);
  });
  await t('a failure is still tried again later, and not before', async () => {
    sent = 0;
    answer = 500;
    const id = await event(`evt_b${run.repeat(3).slice(1)}`);
    assert.deepEqual(await deliver(id), { status: 'pending', statusCode: 500 });
    await deliver(id);
    assert.equal(sent, 1);
    const r = await row(id);
    assert.deepEqual([r.status, r.attempts, r.later], ['pending', 1, true]);
  });
  await t('a sender that died is replaced once its turn runs out', async () => {
    sent = 0;
    answer = 200;
    const id = await event(`evt_c${run.repeat(3).slice(1)}`);
    await sql`UPDATE webhook_deliveries SET next_attempt_at = now() - interval '1 second' WHERE id = ${id}`;
    assert.equal((await deliver(id)).status, 'succeeded');
    assert.equal(sent, 1);
  });
} finally {
  await tidy(() => sql`DELETE FROM webhook_endpoints WHERE id = ${hook}`);
}
await finish();
