/**
 * What the customer may know and what only staff may (npm run test:staff-notes):
 * the reason of a suspension, the note beside it, a legal hold on the request
 * log and the payment company's fee. Also the billing details of a customer.
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, user, type User } from './lib/worker-harness.mts';

const [cara, boss, security, billing] = await Promise.all(['cara', 'boss', 'sec', 'bill'].map((n) => user(n)));
await Promise.all([makeAdmin(boss!, 'SUPER_ADMIN'), makeAdmin(security!, 'SECURITY_ADMIN'), makeAdmin(billing!, 'BILLING_ADMIN')]);
const email = `test-cara-${run}@example.com`;
const pay = `pay_${run.padEnd(24, '0').slice(0, 24)}`;
await sql`INSERT INTO payments (id, user_id, reference, purpose, plan_id, billing_interval, price_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, status, paid_at, fee_kobo)
  VALUES (${pay}, ${cara!.id}, ${`ref_${pay}`}, 'new', 'personal_plus', 'monthly', 10000, 10000, 0, 0, 10000, 'success', now(), 150)`;
const log = (id: string) => sql`INSERT INTO api_requests (id, owner_id, environment, method, endpoint, status_code, duration_ms) VALUES (${id}, ${cara!.id}, 'test', 'GET', '/v1/usage', 200, 1)`;
const logs = async () => (await sql`SELECT 1 FROM api_requests WHERE owner_id = ${cara!.id}`).length;
const download = async () => (await fetchRaw(cara!, 'GET', '/api/data/me/export')).text();
const admin = (u: User, path: string, body: unknown) => call(u, 'POST', `/api/admin/users/${cara!.id}/${path}`, body);

await t('billing details: saved, cleaned, limited, and only for a signed-in person', async () => {
  const put = (body: unknown, u: User | null = cara!) => call(u, 'PUT', '/api/billing/details', body);
  const ok = await put({ name: ' Ade\tBooks Ltd ', address: '1 Taiwo Road\r\nIlorin', taxId: 'TIN-1' });
  assert.deepEqual([ok.status, ok.json.details], [200, { name: 'Ade Books Ltd', address: '1 Taiwo Road\nIlorin', taxId: 'TIN-1' }]);
  assert.deepEqual((await call(cara!, 'GET', '/api/billing/details')).json.details, ok.json.details);
  assert.deepEqual((await call(boss!, 'GET', '/api/billing/details')).json.details, { name: '', address: '', taxId: '' });
  assert.deepEqual([(await put({ name: 'x' })).status, (await put({ name: 'x'.repeat(161), address: '', taxId: '' })).status, (await put({}, null)).status], [400, 400, 401]);
  await put(ok.json.details); // nothing new
  assert.equal((await sql`SELECT 1 FROM audit_logs WHERE actor_id = ${cara!.id} AND action = 'BILLING_DETAILS_UPDATED'`).length, 1);
});

await t('the fee is for staff, not for the customer', async () => {
  const staff = (await call(billing!, 'GET', `/api/admin/billing/payments?q=ref_${pay}`)).json.payments;
  assert.equal(staff[0].feeKobo, 150);
  const own = (await call(cara!, 'GET', '/api/billing/payments')).json.payments;
  assert.ok(own.length === 1 && !('feeKobo' in own[0]));
});

await t('a legal hold: only the Super admin sets it, and the customer cannot see it', async () => {
  const reason = 'Court order 12 of 2027';
  assert.equal((await admin(security!, 'legal-hold', { hold: true, reason })).status, 403);
  assert.equal((await admin(boss!, 'legal-hold', { hold: true })).status, 400);
  assert.equal((await admin(boss!, 'legal-hold', { hold: true, reason })).status, 200);
  assert.equal((await admin(boss!, 'legal-hold', { hold: true, reason })).status, 409);
  const seen = async (u: User) => (await call(u, 'GET', `/api/admin/users/${cara!.id}`)).json.legalHoldAtIso;
  assert.ok(await seen(boss!));
  assert.equal(await seen(security!), null);
  const d = await download();
  assert.ok(d.includes('Ade Books Ltd') && !/legal_hold|fee_kobo|fee_checked|Court order/.test(d));
});

await t('a suspension: the customer gets the reason, never the note for staff', async () => {
  const note = `secret-note-${run}`;
  assert.equal((await admin(security!, 'suspend', { reason: 'Your links led to a fake bank.', staffNote: note })).status, 200);
  for (let i = 0; i < 20 && !(await sql`SELECT 1 FROM notifications WHERE user_id = ${cara!.id}`).length; i++) await new Promise((r) => setTimeout(r, 250));
  const told = JSON.stringify(await sql`SELECT title, body FROM notifications WHERE user_id = ${cara!.id}`);
  assert.ok(told.includes('fake bank') && !told.includes(note));
  const row = JSON.stringify(await sql`SELECT * FROM app_users WHERE id = ${cara!.id}`);
  assert.ok(!row.includes(note));
  const action = (await call(security!, 'GET', `/api/admin/users/${cara!.id}`)).json.staffActions.find((a: { action: string }) => a.action === 'USER_SUSPEND');
  assert.deepEqual([action.reason, action.staffNote], ['Your links led to a fake bank.', note]);
  assert.equal((await admin(security!, 'reactivate', { reason: 'Cleared up now' })).status, 200);
  assert.ok(!(await download()).includes(note));
});

await t('the log survives the deletion of the account until the hold ends', async () => {
  await log(`req_${run}_a`);
  const gone = await call(cara!, 'POST', '/api/data/me/delete', { email });
  assert.deepEqual([gone.status, await logs()], [200, 1]);
  assert.equal((await sql`SELECT 1 FROM billing_details WHERE user_id = ${cara!.id}`).length, 0);
  assert.equal((await admin(boss!, 'legal-hold', { hold: false, reason: 'The case is closed' })).status, 200);
  assert.equal(await logs(), 0);
});

await sql`DELETE FROM payments WHERE id = ${pay}`;
await finish();
