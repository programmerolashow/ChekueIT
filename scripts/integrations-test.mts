/**
 * Administration → Integrations: every outside service is listed, checked for
 * real with one harmless read, and never shows a secret. Only admins see it.
 * Run: npm run test:integrations
 */
import assert from 'node:assert/strict';
import { call, finish, makeAdmin, t, user } from './lib/worker-harness.mts';

const [boss, someone] = await Promise.all([user('integ-admin'), user('integ-user')]);
type P = { id: string; name: string; configured: boolean; health?: string; detail?: string; latencyMs?: number };
try {
  await makeAdmin(boss, 'SUPER_ADMIN');
  await t('every service is listed and answers', async () => {
    const r = await call(boss, 'GET', '/api/admin/integrations');
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const list = r.json.providers as P[];
    for (const p of list) process.stdout.write(`     ${p.id}: ${p.configured ? p.health : 'not set up'} ${p.latencyMs ?? '-'} ms · ${p.detail}\n`);
    assert.deepEqual(list.map((p) => p.id), [
      'gemini_forensics', 'urlhaus', 'openphish', 'rdap', 'safe_browsing', 'virustotal',
      'paystack', 'flutterwave', 'paddle', 'resend', 'veryfi', 'neon_postgres', 'neon_auth', 'cloudflare_r2', 'cloudflare_dns', 'crt_sh',
    ]);
    // Our own keys must be accepted. crt.sh and other free services may be busy, which is a true answer.
    for (const id of ['paystack', 'flutterwave', 'resend', 'veryfi', 'neon_postgres', 'neon_auth']) {
      const p = list.find((x) => x.id === id)!;
      if (p.configured) assert.notEqual(p.health, 'down', `${id}: ${p.detail}`);
    }
    const text = JSON.stringify(r.json);
    for (const [k, v] of Object.entries(process.env)) if (/KEY|SECRET|DATABASE_URL|HASH/.test(k) && v && v.length > 8) assert.ok(!text.includes(v), `${k} is shown`);
  });
  await t('ordinary people cannot see it, and the public list stays as it was', async () => {
    assert.ok([403, 404].includes((await call(someone, 'GET', '/api/admin/integrations')).status)); // hidden, or refused
    assert.equal((await call(null, 'GET', '/api/admin/integrations')).status, 401);
    assert.ok(!((await call(null, 'GET', '/api/providers')).json.providers as P[]).some((p) => p.id === 'paystack'));
  });
} catch (e) {
  await t('setup', async () => { throw e; });
} finally {
  await finish();
}
