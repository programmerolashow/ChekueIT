/**
 * Phone number after Google sign-in (src/server/phone.ts), against the
 * database in .env: number rules, who is asked, and reading from Google (the
 * People API is faked). Test accounts are deleted at the end.
 * Run: npm run test:phone
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { db } from '../src/server/db.ts';
import { parsePhone, pickGooglePhone, savePhoneFromGoogle, saveTypedPhone, syncPhone } from '../src/server/phone.ts';
import { getSettings } from '../src/server/settings.ts';
import { loadAccess } from '../src/worker/dataRoutes.ts';

let failed = 0;
async function t(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${(e as Error).message}`);
  }
}

const sql = db();
const ids: string[] = [];
const since = Date.parse((await getSettings()).phone_required_since);
assert.ok(since, 'phone_required_since is set (migration 0020)');

/** A Google user with one session, created before or after the cut-off. */
async function user(session: 'old' | 'new', phone: string | null = null) {
  const id = crypto.randomUUID();
  const googleId = `test${id.replace(/\D/g, '').slice(0, 16)}`;
  const at = new Date(session === 'new' ? since + 60_000 : since - 60_000);
  ids.push(id);
  await sql`INSERT INTO neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${id}, 'Phone test', ${`${id}@example.com`}, true, now(), now())`;
  await sql`INSERT INTO neon_auth.account (id, "accountId", "providerId", "userId", scope, "createdAt", "updatedAt") VALUES (${crypto.randomUUID()}, ${googleId}, 'google', ${id}, 'openid', now(), now())`;
  await addSession(id, at);
  await sql`INSERT INTO app_users (id, email, display_name, phone, onboarding_completed_at) VALUES (${id}, ${`${id}@example.com`}, 'Phone test', ${phone}, now())`;
  return { id, googleId };
}
const addSession = (id: string, at: Date) =>
  sql`INSERT INTO neon_auth.session (id, "userId", token, "expiresAt", "createdAt", "updatedAt") VALUES (${crypto.randomUUID()}, ${id}, ${crypto.randomUUID()}, now() + interval '1 hour', ${at.toISOString()}, now())`;
const row = async (id: string) => (await sql`SELECT phone, phone_source, phone_google_id FROM app_users WHERE id = ${id}`)[0];
const google = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

try {
  await Promise.all([
    t('number formats', () => {
      assert.equal(parsePhone('0803 000 0000'), '+2348030000000');
      assert.equal(parsePhone('+234 803 000 0000'), '+2348030000000');
      assert.equal(parsePhone('2348030000000'), '+2348030000000');
      assert.equal(parsePhone('0044 20 7946 0000'), '+442079460000');
      assert.equal(parsePhone('+1 (202) 555-0123'), '+12025550123');
      for (const bad of ['', '12345', 'call me', '202 555 0123', '+234 803 000', '0000000000', null, 8030000000]) assert.equal(parsePhone(bad), null, String(bad));
    }),
    t('local numbers are read as the person\'s own country, never as Nigerian', () => {
      for (const [raw, country, want] of [
        ['07123 456789', 'GB', '+447123456789'], ['9012345678', 'IN', '+919012345678'], ['0712 345678', 'KE', '+254712345678'],
        ['024 412 3456', 'GH', '+233244123456'], ['(415) 555-2671', 'US', '+14155552671'], ['0803 000 0000', 'NG', '+2348030000000'],
        ['+234 803 000 0000', 'GB', '+2348030000000'], ['0803 000 0000', 'GB', null], ['+44 123', 'GB', null],
      ] as const) assert.equal(parsePhone(raw, country), want, `${raw} ${country}`);
    }),
    t('Google profile: primary, then mobile; empty profile = none', () => {
      assert.equal(pickGooglePhone({ phoneNumbers: [{ value: '0803 111 1111', type: 'home' }, { canonicalForm: '+2348032222222', type: 'mobile' }] }), '+2348032222222');
      assert.equal(pickGooglePhone({ phoneNumbers: [{ canonicalForm: '+2348032222222', type: 'mobile' }, { value: '0803 111 1111', metadata: { primary: true } }] }), '+2348031111111');
      assert.equal(pickGooglePhone({}), null);
    }),
    t('still signed in from before: not asked, then asked after signing in again', async () => {
      const u = await user('old');
      assert.equal((await loadAccess(u.id)).phoneRequired, false);
      assert.equal((await syncPhone(u.id)).required, false);
      await addSession(u.id, new Date(since + 60_000));
      assert.equal((await loadAccess(u.id)).phoneRequired, true);
      assert.equal((await syncPhone(u.id)).required, true);
    }),
    t('new sign-in: asked until a number is saved, linked to the Google account', async () => {
      const u = await user('new');
      assert.equal((await loadAccess(u.id)).phoneRequired, true);
      await saveTypedPhone(u.id, '+2348030000000');
      assert.deepEqual(await row(u.id), { phone: '+2348030000000', phone_source: 'user', phone_google_id: u.googleId });
      assert.equal((await loadAccess(u.id)).phoneRequired, false);
    }),
    t('number already on file: linked without asking', async () => {
      const u = await user('new', '+234 803 000 0000');
      assert.equal((await syncPhone(u.id)).required, false);
      assert.deepEqual(await row(u.id), { phone: '+234 803 000 0000', phone_source: 'user', phone_google_id: u.googleId });
    }),
    t('read from Google: saved with source google', async () => {
      const u = await user('new');
      const r = await savePhoneFromGoogle(u.id, 'x', google({ resourceName: `people/${u.googleId}`, phoneNumbers: [{ canonicalForm: '+2348030000001' }] }));
      assert.equal(r, 'saved');
      assert.deepEqual(await row(u.id), { phone: '+2348030000001', phone_source: 'google', phone_google_id: u.googleId });
    }),
    t("another person's Google token is refused", async () => {
      const u = await user('new');
      const r = await savePhoneFromGoogle(u.id, 'x', google({ resourceName: 'people/999', phoneNumbers: [{ canonicalForm: '+2348030000001' }] }));
      assert.equal(r, 'wrong_account');
      assert.equal((await row(u.id)).phone, null);
    }),
    t('no number on Google, or Google refuses: the person is still asked', async () => {
      const u = await user('new');
      assert.equal(await savePhoneFromGoogle(u.id, 'x', google({}, 403)), 'unavailable');
      assert.equal(await savePhoneFromGoogle(u.id, 'x', google({ resourceName: `people/${u.googleId}` })), 'none');
      assert.equal((await loadAccess(u.id)).phoneRequired, true);
    }),
  ]);
} finally {
  await sql`DELETE FROM app_users WHERE id = ANY(${ids})`;
  await sql`DELETE FROM neon_auth.session WHERE "userId"::text = ANY(${ids})`;
  await sql`DELETE FROM neon_auth.account WHERE "userId"::text = ANY(${ids})`;
  await sql`DELETE FROM neon_auth."user" WHERE id::text = ANY(${ids})`;
}
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
