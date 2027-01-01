/**
 * Issuer profiles, signing keys, signed QR codes and how checks are counted,
 * through the real Worker with throwaway accounts.
 *   npm run test:issuer-network
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { CompactSign, exportJWK, generateKeyPair } from 'jose';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, tidy, user } from './lib/worker-harness.mts';

const { evaluateIssuer, loadApprovedProfiles, verifySignedToken } = await import('../src/server/issuer/engine.ts');

const reason = 'Automated test';
const [boss, owner, dev] = await Promise.all(['boss', 'owner', 'dev'].map(user));
const org = `org_isn${run}`;
const kid = `isn-${run}`;
const hash = () => crypto.randomBytes(32).toString('hex');
const id = (p: string, n = 12) => `${p}_${crypto.randomBytes(n).toString('hex')}`;
const api = (key: string, method: string, path: string, body?: unknown) => fetchRaw(null, method, `/api/v1${path}`, body, { authorization: `Bearer ${key}` });
const want = async (status: number, r: Promise<{ status: number; json: any }>) => {
  const x = await r;
  assert.equal(x.status, status, `${x.status} ${JSON.stringify(x.json)}`);
  return x.json;
};

try {
  await makeAdmin(boss, 'SUPER_ADMIN');
  await sql`UPDATE app_users SET account_type = 'developer', developer_enabled = true WHERE id = ${dev.id}`;
  await sql`INSERT INTO organizations (id, name, sector, owner_id, account_category, org_type, verification_status, region)
    VALUES (${org}, ${`Issuer Test ${run}`}, 'Education', ${owner.id}, 'institution', 'educational_institution', 'verified', 'Kwara')`;
  await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${owner.id}, 'o@example.com', 'owner')`;

  /* ------------------------------------------------------- Signed QR codes */
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { extractable: true });
  const pub = await exportJWK(publicKey);
  await sql`INSERT INTO issuer_signing_keys (id, org_id, kid, alg, public_jwk, fingerprint, created_by)
    VALUES (${id('isk', 10)}, ${org}, ${kid}, 'EdDSA', ${JSON.stringify(pub)}::jsonb, ${hash()}, ${owner.id})`;
  const code = async (claims: Record<string, string>) => `CHKV1:${await new CompactSign(new TextEncoder().encode(JSON.stringify(claims))).setProtectedHeader({ alg: 'EdDSA', kid }).sign(privateKey)}`;
  const scan = async (claims: Record<string, string>) => (await want(200, call(null, 'POST', '/api/analyze/issuer-code', { payload: await code(claims) }))).result.status;
  const issue = (ref: string, name: string, status: string) => sql`INSERT INTO authoritative_records (id, org_id, reference_number, sha256_hash, document_category, recipient_name, issued_date, status, created_by)
    VALUES (${id('rec')}, ${org}, ${ref}, ${hash()}, 'Degree certificate', ${name}, '2026-07-01', ${status}, ${owner.id})`;

  await t('a genuine code for a revoked document says revoked, whatever the claim is called', async () => {
    await issue('REV-1', 'Ada Obi', 'revoked');
    await issue('OK-1', 'Ada Obi', 'active');
    assert.equal(await scan({ ref: 'REV-1', name: 'Ada Obi' }), 'revoked_document');
    assert.equal(await scan({ ref: ' rev-1 ' }), 'revoked_document');
    assert.equal(await scan({ certno: 'REV-1', name: 'Ada Obi' }), 'revoked_document');
    assert.equal(await scan({ ref: 'OK-1', name: 'Ada Obi' }), 'valid');
    assert.equal(await scan({ ref: 'NEVER-REGISTERED' }), 'valid');
  });
  await t('one reference for several people: the signed name decides, and a reissued document counts', async () => {
    await issue('BATCH-7', 'Ada Obi', 'revoked');
    await issue('BATCH-7', 'Musa Bello', 'active');
    assert.equal(await scan({ ref: 'BATCH-7', name: 'Ada Obi' }), 'revoked_document');
    assert.equal(await scan({ ref: 'BATCH-7', name: 'Musa Bello' }), 'valid');
    await issue('BATCH-7', 'Ada Obi', 'active');
    assert.equal(await scan({ ref: 'BATCH-7', name: 'Ada Obi' }), 'valid');
  });
  await t('a document carrying a revoked code fails, with and without an issuer profile', async () => {
    const token = await verifySignedToken(await code({ ref: 'REV-1', name: 'Ada Obi' }));
    const profile = { id: 'p', orgId: org, organizationName: 'Trust Test', name: 'Degree', documentCategory: 'Degree', version: 1, definition: { aliases: [], domains: [], fields: [], variants: [], rules: [] } };
    for (const p of [null, profile]) {
      const r = evaluateIssuer({ ctx: { token, profile: p, matchedBy: p ? 'signature' : 'none', claimedIssuer: null }, ocrText: '', extractedFields: [], authMatch: { status: 'none' } } as any)!;
      assert.equal(r.result, 'issuer_verification_failed');
      assert.match(r.explanation, /revoked this document/);
    }
  });

  /* ------------------------------------------- Profiles, keys and counting */
  const at = `/api/data/issuer/orgs/${org}`;
  const definition = { aliases: ['Trust Test'], domains: ['trust-test.example'], fields: [], variants: [], rules: [] };
  const draft = (over: object = {}) => ({ name: 'Degree profile', documentCategory: 'Degree certificate', definition, ...over });
  const types = async () => (await want(200, call(null, 'GET', `/api/issuers/${org}`))).documentTypes;
  const review = async (p: any, decision: string) => (await want(200, call(boss, 'POST', `/api/admin/issuer-profiles/${p.id}/review`, { decision, reason, updatedAtIso: p.updatedAtIso }))).profile;
  let profile: any;
  await t('a withdrawn code fails wherever it is checked, and works again when it is brought back', async () => {
    const { linkFingerprint, signedFingerprint } = await import('../src/shared/qrCodes.ts');
    const codes = `/api/data/org/${org}/codes`;
    const ref = `WD-${run}`;
    const text = await code({ ref, name: 'Ada Obi' });
    const other = await code({ ref, name: 'Bola Ade' });
    const status = async (payload: string) => (await want(200, call(null, 'POST', '/api/analyze/issuer-code', { payload }))).result.status;
    await want(409, call(owner, 'POST', codes, { kind: 'signed', kid: 'not-ours', codes: [{ reference: ref, fingerprint: await signedFingerprint(text) }] }));
    await want(400, call(owner, 'POST', codes, { kind: 'signed', kid, codes: [{ reference: ref }] }));
    await want(201, call(owner, 'POST', codes, { kind: 'signed', kid, codes: [{ reference: ref, fingerprint: await signedFingerprint(text) }, { reference: ref, fingerprint: await signedFingerprint(other) }] }));
    await want(201, call(owner, 'POST', codes, { kind: 'link', codes: [{ reference: ref }, { reference: ref.toLowerCase() }] }));
    const list = async (q: string) => (await want(200, call(owner, 'GET', `${codes}?${q}`))).codes as Array<{ id: string; kind: string }>;
    assert.equal((await list(`q=${ref}`)).length, 3, 'the same link reference is one code');
    assert.equal((await list(`q=${ref}&kind=link`)).length, 1);
    assert.ok(!JSON.stringify(await sql`SELECT * FROM organization_qr_codes WHERE org_id = ${org}`).includes('Ada'), 'the name inside is not kept');
    const [row] = await sql`SELECT id FROM organization_qr_codes WHERE org_id = ${org} AND fingerprint = ${await signedFingerprint(text)}`;
    const set = (id: unknown, b: object, u = owner) => call(u, 'PATCH', `${codes}/${id}`, b);
    assert.equal(await status(text), 'valid');
    await want(400, set(row!.id, { withdrawn: true }));
    assert.ok([403, 404].includes((await set(row!.id, { withdrawn: true, reason: 'Not mine' }, dev)).status));
    await want(200, set(row!.id, { withdrawn: true, reason: 'Printed by mistake' }));
    assert.equal(await status(text), 'revoked_document');
    assert.equal(await status(other), 'valid', 'only that code');
    // The last character of a signature carries unused bits: another spelling of the same signature is the same code.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const spelled = text.slice(0, -1) + alphabet[alphabet.indexOf(text.at(-1)!) ^ 1];
    assert.notEqual(await status(spelled), 'valid');
    await want(200, set(row!.id, { withdrawn: false }));
    assert.equal(await status(text), 'valid');
    // Link codes: the public page.
    await sql`UPDATE organizations SET public_check = true WHERE id = ${org}`;
    await issue(ref, 'Ada Obi', 'active');
    const ask = () => want(200, call(null, 'POST', `/api/issuers/${org}/check`, { reference: ` ${ref.toLowerCase()} ` }));
    assert.equal((await ask()).result, 'active');
    const [link] = await sql`SELECT id FROM organization_qr_codes WHERE org_id = ${org} AND fingerprint = ${await linkFingerprint(ref)}`;
    await want(200, set(link!.id, { withdrawn: true, reason: 'Printed by mistake' }));
    const answer = await ask();
    assert.deepEqual([answer.result, Object.keys(answer).sort()], ['code_withdrawn', ['result', 'withdrawnOn']], 'the reason stays with the team');
    assert.equal((await want(409, call(owner, 'POST', codes, { kind: 'link', codes: [{ reference: ref }] }))).code, 'withdrawn');
    assert.equal((await list(`q=${ref}&status=withdrawn`)).length, 1);
    await want(200, set(link!.id, { withdrawn: false }));
    assert.equal((await ask()).result, 'active');
    await sql`UPDATE organizations SET public_check = false WHERE id = ${org}`;
    await sql`DELETE FROM authoritative_records WHERE org_id = ${org} AND reference_number = ${ref}`;
  });
  await t('an approved profile stays live, unchanged, while a draft is edited, sent and turned down', async () => {
    profile = (await want(200, call(owner, 'POST', `${at}/profiles`, draft()))).profile;
    assert.deepEqual([profile.isLive, await types()], [false, []]);
    const send = async () => (await want(200, call(owner, 'POST', `${at}/profiles/${profile.id}/submit`))).profile;
    const edit = async (over: object) => (await want(200, call(owner, 'PUT', `${at}/profiles/${profile.id}`, draft(over)))).profile;
    const live = async () => (await loadApprovedProfiles(org)).map((p) => [p.name, p.documentCategory, p.definition.aliases[0], p.version]);
    const first = [['Degree profile', 'Degree certificate', 'Trust Test', 1]];
    profile = await review(await send(), 'approve');
    assert.deepEqual([profile.status, profile.isLive, profile.hasUnapprovedChanges, await live()], ['approved', true, false, first]);
    profile = await edit({ name: 'New name', documentCategory: 'Diploma', definition: { ...definition, aliases: ['Somebody Else'] } });
    assert.deepEqual([profile.status, profile.isLive, profile.hasUnapprovedChanges], ['draft', true, true]);
    assert.deepEqual([await live(), await types()], [first, ['Degree certificate']]);
    // A new name alone is a change that needs review too.
    assert.equal((await edit({ documentCategory: 'Diploma' })).status, 'draft');
    profile = await send();
    assert.deepEqual(await live(), first);
    profile = await review(profile, 'reject');
    assert.deepEqual([profile.status, profile.isLive, await live()], ['rejected', true, first]);
    assert.equal((await want(200, call(owner, 'GET', `/api/data/org/${org}/home`))).counts.liveProfiles, 1);
    assert.equal((await edit({})).status, 'approved', 'back to what was approved');
    await edit({ documentCategory: 'Diploma' });
    profile = await review(await send(), 'approve');
    assert.deepEqual([await live(), await types()], [[['Degree profile', 'Diploma', 'Trust Test', 2]], ['Diploma']]);
  });
  await t('staff can still take a live profile out while its draft is being edited', async () => {
    profile = (await want(200, call(owner, 'PUT', `${at}/profiles/${profile.id}`, draft({ name: 'Edited again' })))).profile;
    const listed = (await want(200, call(boss, 'GET', '/api/admin/issuer-profiles?status=approved'))).profiles;
    assert.ok(listed.some((p: any) => p.id === profile.id), 'listed as live');
    profile = await review(profile, 'suspend');
    assert.deepEqual([profile.isLive, await types(), (await loadApprovedProfiles(org)).length], [false, [], 0]);
    await sql`DELETE FROM issuer_profiles WHERE id = ${profile.id}`;
  });
  await t('the developer API checks a signed code against the key, and never calls it verified', async () => {
    const k = await want(200, call(dev, 'POST', '/api/data/api-keys', { name: 'Codes', environment: 'test' }));
    const check = async (payload: string, extra: object = {}) => {
      const r = await api(k.rawSecret, 'POST', '/verify/qr', { payload, ...extra });
      const { data } = (await r.json()) as any;
      assert.deepEqual([r.status, data.status, data.type], [200, 'completed', 'qr']);
      return data.result;
    };
    const genuine = await code({ ref: 'OK-1', name: 'Ada Obi' });
    const [good, revoked, altered, unknown, damaged, link] = await Promise.all([
      check(` ${genuine} `, { expected_domain: 'example.com' }), check(await code({ ref: 'REV-1', name: 'Ada Obi' })),
      check(`${genuine.slice(0, -8)}${genuine.endsWith('AAAAAAAA') ? 'BBBBBBBB' : 'AAAAAAAA'}`), check((await code({ ref: 'OK-1' })).replace(/^CHKV1:[^.]+/, `CHKV1:${Buffer.from('{"alg":"EdDSA","kid":"nobody-knows"}').toString('base64url')}`)),
      check('CHKV1:broken'), check('plain words'),
    ]);
    const brief = (r: any) => [r.verdict, r.classification, r.details.issuer_code.status];
    assert.deepEqual(brief(good), ['safe_indicators', 'low_risk', 'valid']);
    assert.deepEqual(good.details.issuer_code.claims, { ref: 'OK-1', name: 'Ada Obi' });
    assert.equal(good.details.issuer_code.organization_name, `Issuer Test ${run}`);
    assert.equal(good.limitations.length, 2);
    assert.deepEqual(brief(revoked), ['high_risk', 'critical_risk', 'revoked_document']);
    assert.deepEqual(brief(altered), ['high_risk', 'critical_risk', 'invalid']);
    assert.equal(altered.details.issuer_code.claims, null, 'altered details are not repeated');
    assert.deepEqual([brief(unknown), brief(damaged)], [['suspicious', 'elevated_risk', 'unknown_key'], ['suspicious', 'elevated_risk', 'malformed']]);
    assert.equal(link.details.issuer_code, undefined, 'other payloads are analysed as before');
    await sql`DELETE FROM api_verifications WHERE key_id = ${k.record.id}`;
    await sql`DELETE FROM api_keys WHERE id = ${k.record.id}`;
  });
  await t('a retired key: printed codes stay valid; a revoked key: they all fail', async () => {
    const [{ id: keyId }] = await sql`SELECT id FROM issuer_signing_keys WHERE kid = ${kid}`;
    const set = (body: object, who = owner) => call(who, 'PATCH', `${at}/keys/${keyId}`, body);
    assert.equal((await want(200, set({ status: 'retired' }))).key.status, 'retired');
    assert.equal(await scan({ ref: 'OK-1', name: 'Ada Obi' }), 'valid');
    await want(409, set({ status: 'retired' }));
    assert.equal((await want(200, set({ status: 'active' }))).key.status, 'active');
    await want(200, set({ status: 'retired' }));
    await want(400, set({}));
    await want(400, set({ status: 'revoked' }));
    await want(403, set({ status: 'revoked', reason: 'Not my key' }, dev));
    assert.equal(await scan({ ref: 'OK-1' }), 'valid', 'refused requests changed nothing');
    const evaluate = async () => evaluateIssuer({ ctx: { token: await verifySignedToken(await code({ ref: 'OK-1' })), profile: null, matchedBy: 'none', tokenPayloads: [] }, ocrText: '', extractedFields: [], authMatch: { matched: false } })!;
    const genuine = await evaluate();
    assert.deepEqual([genuine.result, genuine.signature.status, genuine.orgId], ['inconclusive', 'valid', org]);
    assert.equal((await want(200, set({ status: 'revoked', reason: 'The key file was stolen' }))).key.revokeReason, 'The key file was stolen');
    assert.equal(await scan({ ref: 'OK-1' }), 'revoked_key');
    assert.equal((await evaluate()).result, 'issuer_verification_failed');
    await want(409, set({ status: 'active' }));
    const log = await sql`SELECT action FROM audit_logs WHERE org_id = ${org} AND target_id = ${keyId} ORDER BY created_at`;
    assert.deepEqual(log.map((l) => l.action), ['ISSUER_KEY_RETIRED', 'ISSUER_KEY_REACTIVATED', 'ISSUER_KEY_RETIRED', 'ISSUER_KEY_REVOKED']);
  });
  await t('every way of checking a document is counted, sandbox and test runs are not', async () => {
    await sql`DELETE FROM issuer_verification_events WHERE org_id = ${org}`;
    await sql`UPDATE organizations SET public_check = true WHERE id = ${org}`;
    const [file] = await sql`SELECT sha256_hash AS h FROM authoritative_records WHERE org_id = ${org} AND reference_number = 'OK-1'`;
    await want(200, call(null, 'POST', `/api/issuers/${org}/check`, { reference: 'OK-1' }));
    await want(200, call(null, 'POST', `/api/issuers/${org}/check`, { reference: 'NOT-THERE' }));
    await scan({ ref: 'OK-1' });
    // The same code through the developer API, one key per environment.
    for (const environment of ['live', 'test']) {
      const k = await want(200, call(dev, 'POST', '/api/data/api-keys', { name: 'Count', environment }));
      const [r, q] = await Promise.all([
        api(k.rawSecret, 'POST', '/issuers/verify-document', { sha256: file.h }),
        api(k.rawSecret, 'POST', '/verify/qr', { payload: await code({ ref: 'OK-1' }) }),
      ]);
      assert.equal(((await q.json()) as any).data.result.details.issuer_code.status, 'revoked_key');
      await sql`DELETE FROM api_verifications WHERE key_id = ${k.record.id}`;
      await sql`DELETE FROM api_keys WHERE id = ${k.record.id}`;
      assert.ok(r.ok, `${environment} ${r.status}`);
    }
    const seen = await sql`SELECT channel, result FROM issuer_verification_events WHERE org_id = ${org} ORDER BY channel, result`;
    assert.deepEqual(seen.map((e) => `${e.channel} ${e.result}`), ['api issuer_confirmed', 'api issuer_verification_failed', 'public inconclusive', 'public issuer_confirmed', 'qr issuer_verification_failed']);
    assert.equal((await want(200, call(owner, 'GET', `/api/data/org/${org}/home`))).counts.documentChecks30d, 5);
  });
} finally {
  await tidy(() => sql`DELETE FROM api_verifications WHERE owner_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM api_keys WHERE owner_id = ${dev.id}`);
  await tidy(() => sql`DELETE FROM organizations WHERE id = ${org}`);
}
await finish();
