/**
 * Data download, account deletion and the country report, with throwaway
 * accounts (npm run test:account-data). Uses the database in .env.
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, files, finish, makeAdmin, run, sql, t, user, type User } from './lib/worker-harness.mts';

const [ann, bob, boss, staff, viewer] = await Promise.all(['ann', 'bob', 'boss', 'staff', 'viewer'].map(user)) as [User, User, User, User, User];
const annEmail = `test-ann-${run}@example.com`;
const tag = ann.id.slice(0, 8);
const payId = (n: string) => `pay_${n.repeat(16)}${tag}`;
const org = `org_${run}`;
const key = `community/crp_${'a'.repeat(12)}${tag}/0.png`;
files.set(key, { bytes: new Uint8Array([1]) });

const check = (u: User, id: string, orgId: string | null) => sql`
  INSERT INTO verifications (id, reference_id, owner_id, org_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload)
  VALUES (${id}, ${`REF-${id}`}, ${u.id}, ${orgId}, 'url', 'private subject', 80, 'High Risk', 'HIGH RISK', '-', '{}'::jsonb)`;
await sql`UPDATE app_users SET country = 'KE', first_name = 'Ann', last_seen_at = now(), phone_google_id = 'google-secret-id' WHERE id = ${ann.id}`;
await sql`INSERT INTO organizations (id, name, official_domain, sector, owner_id) VALUES (${org}, ${`Test ${run}`}, 'example.com', 'Test', ${boss.id})`;
await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${ann.id}, ${annEmail}, 'analyst')`;
await Promise.all([check(ann, `ver_own_${tag}`, null), check(ann, `ver_org_${tag}`, org), check(bob, `ver_bob_${tag}`, null)]);
await sql`INSERT INTO shared_reports (id, reference_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload, integrity)
  VALUES (${`share_${tag}_0123456789`}, ${`REF-ver_own_${tag}`}, 'url', 'private subject', 80, 'High Risk', 'HIGH RISK', '-', '{}'::jsonb, '{}'::jsonb)`;
await sql`INSERT INTO community_reports (id, reporter_id, category, subject_kind, subject_value, description, evidence_text, evidence_files)
  VALUES (${`crp_${'a'.repeat(12)}${tag}`}, ${ann.id}, (SELECT category FROM community_reports LIMIT 1), 'url', 'scam.example', 'my private words', 'pasted chat', ${JSON.stringify([{ key }])}::jsonb)`;
const plan = (await sql`SELECT id FROM api_plans WHERE NOT is_default AND audience = 'personal' LIMIT 1`)[0]!.id;
const pay = (id: string, status: string) => sql`
  INSERT INTO payments (id, user_id, reference, purpose, plan_id, billing_interval, price_kobo, subtotal_kobo, vat_rate, vat_kobo, total_kobo, status)
  VALUES (${id}, ${ann.id}, ${`ref_${id}`}, 'new', ${plan}, 'monthly', 1000, 1000, 0, 0, 1000, ${status})`;
await pay(payId('a'), 'success');

await t('the download holds the person\'s data, no one else\'s, and no secrets', async () => {
  const res = await fetchRaw(ann, 'GET', '/api/data/me/export');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control')!, /no-store/);
  const text = await res.text();
  const d = JSON.parse(text);
  assert.equal(d.account[0].email, annEmail);
  assert.deepEqual(d.checks.map((v: { id: string }) => v.id).sort(), [`ver_org_${tag}`, `ver_own_${tag}`]);
  assert.equal(d.community_reports[0].description, 'my private words');
  assert.equal(d.payments.length, 1);
  assert.ok(!text.includes(bob.id) && !text.includes('google-secret-id') && !text.includes(key));
  for (const name of ['key_hash', 'token_hash', 'secret_encrypted', 'authorization_enc', 'moderator_note', 'storage_key']) assert.ok(!text.includes(`"${name}"`), name);
});
await t('nobody signed out can download or delete', async () => {
  assert.equal((await call(null, 'GET', '/api/data/me/export')).status, 401);
  assert.equal((await call(null, 'POST', '/api/data/me/delete', { email: annEmail })).status, 401);
});

await t('the country report counts people and keeps money behind billing access', async () => {
  await Promise.all([makeAdmin(staff, 'BILLING_ADMIN'), makeAdmin(viewer, 'ADMIN')]);
  assert.equal((await call(bob, 'GET', '/api/admin/regions')).status, 404);
  for (const u of [staff, viewer]) {
    const { status, json } = await call(u, 'GET', '/api/admin/regions');
    const [role] = await sql`SELECT role FROM admin_roles WHERE user_id = ${u.id}`;
    const { permissionsFor } = await import('../src/server/rbac.ts');
    const allowed = permissionsFor(role!.role);
    assert.equal(status, allowed.includes('analytics.read') ? 200 : 403, String(role!.role));
    if (status !== 200) continue;
    const kenya = json.countries.find((x: { country: string }) => x.country === 'KE');
    assert.ok(kenya.users >= 1 && kenya.active >= 1 && kenya.checks >= 2 && kenya.reports >= 1);
    assert.equal(json.money !== null, allowed.includes('billing.read'));
    for (const p of json.money?.payments ?? []) assert.match(p.currency, /^[A-Z]{3}$/);
  }
});

await t('deleting needs the right email and is refused while something is open', async () => {
  assert.equal((await call(ann, 'POST', '/api/data/me/delete', {})).status, 400);
  assert.equal((await call(ann, 'POST', '/api/data/me/delete', { email: 'someone@example.com' })).status, 400);
  assert.equal((await call(boss, 'POST', '/api/data/me/delete', { email: `test-boss-${run}@example.com` })).json.code, 'owns_organisation');
  assert.equal((await call(viewer, 'POST', '/api/data/me/delete', { email: `test-viewer-${run}@example.com` })).json.code, 'staff_account');
  await pay(payId('b'), 'pending');
  assert.equal((await call(ann, 'POST', '/api/data/me/delete', { email: annEmail })).json.code, 'payment_in_progress');
  await sql`DELETE FROM payments WHERE id = ${payId('b')}`;
  assert.equal((await sql`SELECT email FROM app_users WHERE id = ${ann.id}`)[0]!.email, annEmail, 'nothing was changed');
});

await t('deleting removes what is personal and keeps what must stay', async () => {
  await sql`INSERT INTO neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${ann.id}, 'Ann', ${annEmail}, true, now(), now())`;
  const res = await call(ann, 'POST', '/api/data/me/delete', { email: annEmail.toUpperCase() });
  assert.deepEqual([res.status, res.json], [200, { ok: true }]);
  const [u] = await sql`SELECT * FROM app_users WHERE id = ${ann.id}`;
  assert.deepEqual([u!.email, u!.display_name, u!.first_name, u!.phone, u!.country, u!.phone_google_id, u!.status], [`${ann.id}@deleted.invalid`, 'Deleted account', null, null, null, null, 'suspended']);
  assert.deepEqual((await sql`SELECT id FROM verifications WHERE owner_id = ${ann.id}`).map((r) => r.id), [`ver_org_${tag}`], 'only the organisation\'s check stays');
  assert.equal((await sql`SELECT 1 FROM verifications WHERE owner_id = ${bob.id}`).length, 1, 'other people are untouched');
  assert.equal((await sql`SELECT 1 FROM shared_reports WHERE reference_id = ${`REF-ver_own_${tag}`}`).length, 0);
  const [r] = await sql`SELECT * FROM community_reports WHERE reporter_id = ${ann.id}`;
  assert.deepEqual([r!.subject_value, r!.evidence_text, r!.evidence_files], ['scam.example', null, []]);
  assert.ok(!String(r!.description).includes('private') && !files.has(key), 'words and screenshots are gone');
  assert.equal((await sql`SELECT 1 FROM payments WHERE user_id = ${ann.id}`).length, 1, 'payments stay');
  assert.equal((await sql`SELECT 1 FROM organization_members WHERE user_id = ${ann.id}`).length, 0);
  assert.equal((await sql`SELECT 1 FROM neon_auth."user" WHERE id::text = ${ann.id}`).length, 0, 'the sign-in is gone');
  // No column of any table still holds the email.
  for (const [table, column] of [['audit_logs', 'actor_email'], ['email_log', 'to_email'], ['feedback', 'contact_email'], ['organization_members', 'email']]) {
    assert.equal((await sql.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [annEmail])).length, 0, `${table}.${column}`);
  }
});
await t('a sign-in token that is still valid cannot bring the account back', async () => {
  for (const [m, p] of [['POST', '/api/data/me/sync'], ['GET', '/api/data/me/export']] as const) assert.equal((await call(ann, m, p)).json.code, 'account_deleted');
  assert.match(String((await sql`SELECT email FROM app_users WHERE id = ${ann.id}`)[0]!.email), /@deleted\.invalid$/);
});
await t('staff no longer see a deleted account, and cannot reopen it', async () => {
  const list = await call(viewer, 'GET', `/api/admin/users?q=${ann.id}`);
  assert.deepEqual([list.status, list.json.users.length], [200, 0]);
  assert.equal((await call(viewer, 'POST', `/api/admin/users/${ann.id}/reactivate`, { reason: 'testing this' })).status, 404);
});

await sql`DELETE FROM verifications WHERE id = ${`ver_org_${tag}`}`;
await sql`DELETE FROM community_reports WHERE reporter_id = ${ann.id}`;
await sql`DELETE FROM payments WHERE user_id = ${ann.id}`;
await sql`DELETE FROM organizations WHERE id = ${org}`;
await finish();
