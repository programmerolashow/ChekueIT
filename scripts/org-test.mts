/**
 * Organisation workspace: rules, then the real routes with throwaway accounts
 * (npm run test:org). Uses the database in .env; removes what it creates.
 */
import assert from 'node:assert/strict';
import { call, fetchRaw, finish, makeAdmin, run, sql, t, user, users, type User } from './lib/worker-harness.mts';
import { csvCell, parseCsv, toCsv } from '../src/shared/csv.ts';
import { certificateLink, loadSigner } from '../src/lib/issuerCodes.ts';
import { isRealDate, nameMatches, orgCan, validateRecord } from '../src/server/org.ts';

delete process.env.RESEND_API_KEY; // never email from a test

const eq: typeof assert.equal = assert.equal;
const hash = (n: number) => n.toString(16).padStart(64, '0');
const rec = (n: number, extra = {}) => ({ referenceNumber: `T-${run}-${n}`, sha256Hash: hash(n), documentCategory: 'Certificate', recipientName: `Ada Obi ${n}`, issuedDate: '2026-07-01', ...extra });

await t('csv: quotes, newlines, BOM, semicolons, formula cells', async () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\n'), [['a', 'b'], ['x, "y"', '1\n2']]);
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  eq(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.deepEqual(parseCsv(toCsv([['a,b', 'c"d']])), [['a,b', 'c"d']]);
});
await t('rules: dates, records, roles, names', async () => {
  eq(isRealDate('2026-02-30'), false);
  eq(isRealDate('2028-02-29'), true);
  eq(validateRecord(rec(1, { sha256Hash: 'zz' })).ok, false);
  eq(validateRecord(rec(1, { issuedDate: '01/07/2026' })).ok, false);
  eq(orgCan('viewer', 'register'), false);
  eq(orgCan('analyst', 'revoke'), false);
  eq(orgCan(null, 'read'), false);
  eq(nameMatches('obi ada', 'Ada Ngozi Obi'), true);
  eq(nameMatches('Obi', 'Ada Ngozi Obi'), false);
  eq(nameMatches('Ada Bello', 'Ada Ngozi Obi'), false);
});

const [owner, ana, vic, out] = await Promise.all([user('owner'), user('ana'), user('vic'), user('out')]);
const org = `org_test${run}`;
const other = `org_other${run}`;
await sql`INSERT INTO organizations (id, name, official_domain, sector, owner_id, verification_status) VALUES (${org}, 'Test College', 'college.example', 'Education', ${owner.id}, 'pending'), (${other}, 'Other Org', 'other.example', 'Education', ${out.id}, 'verified')`;
await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${owner.id}, 'o@example.com', 'owner'), (${other}, ${out.id}, 'x@example.com', 'owner')`;
const base = `/api/data/org/${org}`;
const as = (u: User | null, m: string, p: string, b?: unknown) => call(u, m, `${base}${p}`, b);
const status = async (want: number, r: Promise<{ status: number; json: any }>) => {
  const x = await r;
  eq(x.status, want, `${x.status} ${JSON.stringify(x.json)}`);
  return x.json;
};

try {
  await t('outsiders and guests see nothing', async () => {
    const pages = ['/home', '/team', '/records', '/activity', '/checks', '/batches', '/settings'];
    await Promise.all(pages.flatMap((p) => [status(404, as(out, 'GET', p)), status(401, as(null, 'GET', p))]));
  });

  await t('unverified organisation cannot register documents', async () => {
    eq((await status(403, as(owner, 'POST', '/records', rec(1)))).code, 'org_not_verified');
    await status(403, as(owner, 'POST', '/records/import', { rows: [rec(1)] }));
  });

  await t('settings: edit, reply to reviewer, then locked once verified', async () => {
    await status(400, as(owner, 'PATCH', '/settings', { officialDomain: 'nope' }));
    eq((await status(200, as(owner, 'PATCH', '/settings', { address: '1 Test Road, Ilorin' }))).organization.address, '1 Test Road, Ilorin');
    await status(409, as(owner, 'POST', '/review-reply', { message: 'Nobody asked me anything.' }));
    await sql`UPDATE organizations SET verification_status = 'info_requested', review_reason = 'Send your licence' WHERE id = ${org}`;
    eq((await status(200, as(owner, 'GET', '/settings'))).canReply, true);
    await status(200, as(owner, 'POST', '/review-reply', { message: 'Our licence number is 1234.' }));
    const s = await status(200, as(owner, 'GET', '/settings'));
    eq(s.organization.verificationStatus, 'pending');
    eq(s.replies.length, 1);
    await sql`UPDATE organizations SET verification_status = 'verified' WHERE id = ${org}`;
    eq((await status(409, as(owner, 'PATCH', '/settings', { displayName: 'First Bank' }))).code, 'verified_details_locked');
    await status(200, as(owner, 'PATCH', '/settings', { contactEmail: 'office@college.example' }));
  });

  await t('invites: only the invited email can accept, once', async () => {
    const mail = (n: string) => `test-${n}-${run}@example.com`;
    await status(400, as(owner, 'POST', '/invites', { email: 'bad', role: 'viewer' }));
    await status(400, as(owner, 'POST', '/invites', { email: mail('ana'), role: 'owner' }));
    const a = await status(201, as(owner, 'POST', '/invites', { email: mail('ANA').toUpperCase(), role: 'analyst' }));
    eq(a.emailSent, false);
    await status(409, as(owner, 'POST', '/invites', { email: mail('ana'), role: 'viewer' }));
    await status(404, call(vic, 'POST', `/api/data/org/invites/${a.id}/accept`));
    eq((await status(200, call(ana, 'GET', '/api/data/org/invites'))).invites.length, 1);
    await status(200, call(ana, 'POST', `/api/data/org/invites/${a.id}/accept`));
    await status(404, call(ana, 'POST', `/api/data/org/invites/${a.id}/accept`));
    await status(409, as(owner, 'POST', '/invites', { email: mail('ana'), role: 'viewer' }));
    // The free plan is for two people.
    const full = await status(409, as(owner, 'POST', '/invites', { email: mail('vic'), role: 'viewer' }));
    assert.deepEqual([full.code, (await status(200, as(owner, 'GET', '/team'))).limit], ['plan_limit', 2]);
    await sql`INSERT INTO api_accounts (user_id, plan_id) VALUES (${owner.id}, 'business_plus')`;
    eq((await status(200, as(owner, 'GET', '/team'))).limit, 5);
    const v = await status(201, as(owner, 'POST', '/invites', { email: mail('vic'), role: 'viewer' }));
    await sql`UPDATE organization_invites SET expires_at = now() - interval '1 minute' WHERE id = ${v.id}`;
    await status(404, call(vic, 'POST', `/api/data/org/invites/${v.id}/accept`));
    const v2 = await status(201, as(owner, 'POST', '/invites', { email: mail('vic'), role: 'viewer' }));
    await status(200, call(vic, 'POST', `/api/data/org/invites/${v2.id}/accept`));
    const list = (await status(200, call(vic, 'GET', '/api/data/organizations'))).organizations;
    eq(list.length, 1);
    eq(list[0].role, 'viewer');
  });

  await t("team shares the organisation's plan, then falls back to their own", async () => {
    const { meterCheck, usageWindow, refundCheck, teamPlanFor, usedIn, userSubject } = await import('../src/server/usage.ts');
    const { period } = await usageWindow(owner.id);
    const check = (u: User) => meterCheck({ uid: u.id, isAdmin: false, ip: '192.0.2.1', secret: 'test', kind: 'url' });
    const count = (u: User) => usedIn(userSubject(u.id), period);
    const setUsed = (u: User, n: number) => sql`INSERT INTO usage_counters (subject, period, used) VALUES (${userSubject(u.id)}, ${period}, ${n}) ON CONFLICT (subject, period) DO UPDATE SET used = ${n}`;
    const team = await teamPlanFor(ana.id);
    eq(team?.ownerId, owner.id);
    eq(await teamPlanFor(owner.id), null);
    eq(await teamPlanFor(out.id), null);
    const r = await check(ana);
    if (r.ok === false) throw new Error(r.message);
    assert.deepEqual([await count(owner), await count(ana)], [1, 0]);
    await refundCheck(r.reservation);
    eq(await count(owner), 0);
    // One left: two people at once cannot both take it from the team.
    await sql`UPDATE usage_events SET created_at = created_at - interval '2 hours' WHERE user_id = ${ana.id}`;
    await setUsed(owner, team!.limit! - 1);
    const both = await Promise.all([check(ana), check(vic)]);
    assert.deepEqual(both.map((x) => x.ok), [true, true]);
    eq(await count(owner), team!.limit);
    eq((await count(ana)) + (await count(vic)), 1);
    const [n] = await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${owner.id} AND title = 'Your team has used all its checks'`;
    eq(n.n, 1);
    await setUsed(ana, 1000);
    const none = await check(ana);
    eq(none.ok === false && none.scope, 'plan_monthly');
    const seen = await status(200, as(owner, 'GET', '/team'));
    eq(seen.checks.shared, true);
    eq(seen.members.reduce((sum: number, m: any) => sum + m.checksUsed, 0), 1);
    eq((await status(200, as(vic, 'GET', '/team'))).members[0].checksUsed, null);
    eq((await status(200, call(ana, 'GET', '/api/billing/overview'))).usage.team.used, team!.limit);
    // Someone who runs their own organisation never spends another's checks; a suspended one shares nothing.
    await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${out.id}, 'x@example.com', 'viewer')`;
    eq(await teamPlanFor(out.id), null);
    await sql`DELETE FROM organization_members WHERE org_id = ${org} AND user_id = ${out.id}`;
    await sql`UPDATE organizations SET verification_status = 'suspended' WHERE id = ${org}`;
    eq(await teamPlanFor(ana.id), null);
    await sql`UPDATE organizations SET verification_status = 'verified' WHERE id = ${org}`;
  });

  let first = '';
  await t('documents: roles, duplicates, import report', async () => {
    await status(403, as(vic, 'POST', '/records', rec(1)));
    await status(403, as(vic, 'POST', '/records/import', { rows: [rec(1)] }));
    first = (await status(201, as(ana, 'POST', '/records', rec(1)))).id;
    await status(409, as(owner, 'POST', '/records', rec(1)));
    const r = await status(200, as(ana, 'POST', '/records/import', { rows: [rec(1), rec(2), rec(2), rec(3, { issuedDate: '2026-13-01' }), rec(4, { recipientName: '100%_Real' })] }));
    assert.deepEqual(r.results.map((x: any) => x.status), ['duplicate', 'added', 'duplicate', 'invalid', 'added']);
    eq(r.added, 2);
    await status(400, as(ana, 'POST', '/records/import', { rows: Array.from({ length: 201 }, (_, i) => rec(i)) }));
  });

  await t('documents: whole team sees them; search treats % and _ literally', async () => {
    eq((await status(200, as(vic, 'GET', '/records'))).total, 3);
    eq((await status(200, as(vic, 'GET', `/records?q=${encodeURIComponent('100%_')}`))).total, 1);
    eq((await status(200, as(vic, 'GET', `/records?q=${encodeURIComponent('%')}`))).total, 1);
    eq((await status(200, as(vic, 'GET', `/records?q=${hash(2)}`))).total, 1);
    await status(404, call(out, 'GET', `/api/data/org/${other}/records/${first}`));
  });

  await t('revoking needs the owner and a reason, and is recorded', async () => {
    await status(403, as(ana, 'PATCH', `/records/${first}`, { status: 'revoked', reason: 'Issued in error' }));
    await status(400, as(owner, 'PATCH', `/records/${first}`, { status: 'revoked' }));
    await status(200, as(owner, 'PATCH', `/records/${first}`, { status: 'revoked', reason: 'Issued in error' }));
    await status(409, as(owner, 'PATCH', `/records/${first}`, { status: 'revoked', reason: 'Issued in error' }));
    const d = await status(200, as(vic, 'GET', `/records/${first}`));
    eq(d.record.revokeReason, 'Issued in error');
    eq(d.history.length, 2);
    eq((await status(200, as(vic, 'GET', '/records?status=revoked'))).total, 1);
  });

  await t('shared checks: only after opting in, only newer ones', async () => {
    const add = (id: string) => sql`INSERT INTO verifications (id, reference_id, owner_id, org_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload)
      VALUES (${id}, 'REF-TEST', ${ana.id}, ${org}, 'url', 'example.com', 80, 'Critical Risk', 'HIGH RISK', 'x', '{"inputUrl":"https://example.com/"}'::jsonb)`;
    await add(`ver_a${run}`);
    eq((await status(200, as(owner, 'GET', '/checks'))).total, 0);
    await status(404, as(owner, 'GET', `/checks/ver_a${run}`));
    await status(200, as(ana, 'PUT', '/sharing', { enabled: true }));
    eq((await status(200, as(owner, 'GET', '/checks'))).total, 0);
    await add(`ver_b${run}`);
    eq((await status(200, as(owner, 'GET', '/checks'))).total, 1);
    await status(404, as(owner, 'GET', `/checks/ver_a${run}`));
    await status(200, as(vic, 'GET', `/checks/ver_b${run}`));
    await status(200, as(ana, 'PUT', '/sharing', { enabled: false }));
    eq((await status(200, as(owner, 'GET', '/checks'))).total, 0);
  });

  await t('batches: starter only, results copied from the stored check', async () => {
    await status(403, as(vic, 'POST', '/batches', { urls: ['https://example.com'] }));
    await status(400, as(ana, 'POST', '/batches', { urls: Array.from({ length: 51 }, (_, i) => `https://e${i}.com`) }));
    const { id } = await status(201, as(ana, 'POST', '/batches', { urls: ['https://example.com', 'https://example.com', 'https://b.example'] }));
    eq((await status(200, as(vic, 'GET', `/batches/${id}`))).items.length, 2);
    await status(409, as(owner, 'PATCH', `/batches/${id}/items/1`, { verificationId: `ver_b${run}` }));
    eq((await status(409, as(ana, 'PATCH', `/batches/${id}/items/2`, { verificationId: `ver_b${run}` }))).code, 'other_link');
    await status(200, as(ana, 'PATCH', `/batches/${id}/items/1`, { verificationId: `ver_b${run}`, riskScore: 1 }));
    await status(200, as(ana, 'PATCH', `/batches/${id}/items/2`, { error: 'Timed out' }));
    const b = (await status(200, as(owner, 'GET', '/batches'))).batches[0];
    assert.deepEqual(b.counts, { dangerous: 1, suspicious: 0, safe: 0, noAnswer: 0, failed: 1, waiting: 0 });
  });
  await t('batches: a check without an answer is never counted as a good one', async () => {
    const links = ['a.example', 'https://b.example/x?y=1', 'HTTPS://C.example', 'https://d.example', 'https://e.example', 'https://f.example'];
    const { id } = await status(201, as(ana, 'POST', '/batches', { urls: links }));
    const results = [['SAFE INDICATORS', 'Low Risk', 'https://a.example/'], ['SUSPICIOUS', 'Moderate Risk', 'https://b.example/x?y=1'], ['HIGH RISK', 'Critical Risk', 'https://c.example/'], ['UNVERIFIED', 'Low Risk', 'https://d.example/']];
    for (const [n, [verdict, risk, inputUrl]] of results.entries()) {
      const v = `ver_m${n}${run}`;
      await sql`INSERT INTO verifications (id, reference_id, owner_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload)
        VALUES (${v}, 'REF-TEST', ${ana.id}, 'url', 'x', 10, ${risk}, ${verdict}, 'x', ${JSON.stringify({ inputUrl })}::jsonb)`;
      await status(200, as(ana, 'PATCH', `/batches/${id}/items/${n + 1}`, { verificationId: v }));
    }
    await status(200, as(ana, 'PATCH', `/batches/${id}/items/5`, { error: 'Timed out' }));
    const b = (await status(200, as(owner, 'GET', '/batches'))).batches.find((x: any) => x.id === id);
    assert.deepEqual(b.counts, { dangerous: 1, suspicious: 1, safe: 1, noAnswer: 1, failed: 1, waiting: 1 });
  });

  await t('public page and certificate check: verified only, off by default, never a name', async () => {
    const pub = (m: string, p: string, b?: unknown) => call(null, m, `/api/issuers${p}`, b);
    await status(404, pub('GET', '/org_does_not_exist'));
    const page = await status(200, pub('GET', `/${org}`));
    assert.ok(!JSON.stringify(page).includes('@'), 'no email on the public page');
    await status(400, pub('GET', '?q=te'));
    assert.ok((await status(200, pub('GET', '?q=college.example'))).issuers.some((o: any) => o.id === org));
    const [live] = await sql`SELECT reference_number, recipient_name FROM authoritative_records WHERE org_id = ${org} AND status = 'active' LIMIT 1`;
    const [dead] = await sql`SELECT reference_number FROM authoritative_records WHERE org_id = ${org} AND status = 'revoked' LIMIT 1`;
    const ask = (reference: string, recipientName?: string) => pub('POST', `/${org}/check`, { reference, recipientName });
    eq((await status(403, ask(live.reference_number))).code, 'check_off');
    await status(403, as(ana, 'PUT', '/public-check', { enabled: true }));
    await status(200, as(owner, 'PUT', '/public-check', { enabled: true }));
    const found = await status(200, ask(live.reference_number.toLowerCase()));
    assert.deepEqual([found.result, found.nameMatch], ['active', null]);
    assert.ok(!JSON.stringify(found).includes('Obi'), 'the registered name must not be returned');
    eq((await status(200, ask(live.reference_number, live.recipient_name))).nameMatch, true);
    eq((await status(200, ask(live.reference_number, 'Musa Bello'))).nameMatch, false);
    eq((await status(200, ask(dead.reference_number))).result, 'revoked');
    eq((await status(200, ask('nothing-here'))).result, 'not_found');
    await sql`UPDATE organizations SET verification_status = 'suspended' WHERE id = ${org}`;
    await status(404, ask(live.reference_number));
    await sql`UPDATE organizations SET verification_status = 'verified' WHERE id = ${org}`;
  });

  await t('signed QR codes: only a registered, active key; altered codes fail', async () => {
    const pair = async () => {
      const k = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
      return { pub: (await crypto.subtle.exportKey('jwk', k.publicKey)) as JsonWebKey, priv: (await crypto.subtle.exportKey('jwk', k.privateKey)) as JsonWebKey };
    };
    const [mine, stranger] = await Promise.all([pair(), pair()]);
    const { key } = await status(200, call(owner, 'POST', `/api/data/issuer/orgs/${org}/keys`, { publicJwk: { kty: mine.pub.kty, crv: mine.pub.crv, x: mine.pub.x } }));
    await assert.rejects(loadSigner(JSON.stringify(stranger.priv), [key]), /not registered/);
    await assert.rejects(loadSigner(JSON.stringify(mine.pub), [key]), /no private key/);
    await assert.rejects(loadSigner(JSON.stringify(mine.priv), [{ ...key, status: 'revoked' }]), /revoked/);
    const code = await (await loadSigner(JSON.stringify(mine.priv), [key])).sign({ typ: 'Certificate', ref: 'C-1' });
    const check = async (payload: string) => (await status(200, call(null, 'POST', '/api/analyze/issuer-code', { payload }))).result;
    const good = await check(code);
    assert.deepEqual([good.status, good.claims.ref], ['valid', 'C-1']);
    const [h, , sig] = code.split('.');
    eq((await check(`${h}.${Buffer.from('{"ref":"C-2"}').toString('base64url')}.${sig}`)).status, 'invalid');
    eq(certificateLink('https://x.test', 'org_1', 'A/1 #2'), 'https://x.test/issuers/org_1#ref=A%2F1%20%232');
  });

  await t('website proof: only the right record counts, no answer changes nothing, a lost record undoes it', async () => {
    const real = globalThis.fetch;
    let reply: () => Response = () => new Response('', { status: 500 });
    const asked: string[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input?.url ?? input);
      if (!url.startsWith('https://cloudflare-dns.com/') || !url.includes('type=TXT')) return real(input, init);
      asked.push(new URL(url).searchParams.get('name')!);
      return reply();
    }) as typeof fetch;
    const txt = (...values: string[]) => () => Response.json({ Status: 0, Answer: values.map((data) => ({ type: 16, data })) });
    try {
      const p = await status(200, as(owner, 'GET', '/website-proof'));
      assert.deepEqual([p.recordName, p.provedAtIso], [`_chekueit.${p.domain}`, null]);
      await status(403, as(ana, 'GET', '/website-proof'));
      const proved = async () => Boolean((await status(200, as(owner, 'GET', '/settings'))).organization.websiteProvedAtIso);
      reply = () => Response.json({ Status: 3 });
      await status(409, as(owner, 'POST', '/website-proof'));
      reply = txt('"chekueit-site=somebody-else"', '"v=spf1 -all"');
      await status(409, as(owner, 'POST', '/website-proof'));
      eq(await proved(), false);
      reply = txt('"v=spf1 -all"', `"${p.recordValue.slice(0, 20)}" "${p.recordValue.slice(20)}"`);
      assert.ok((await status(200, as(owner, 'POST', '/website-proof'))).provedAtIso);
      eq(asked.at(-1), p.recordName);
      eq(await proved(), true);
      reply = () => new Response('', { status: 502 });
      await status(503, as(owner, 'POST', '/website-proof'));
      eq(await proved(), true, 'no answer is not a missing record');
      await sql`UPDATE organizations SET official_domain = 'moved.example' WHERE id = ${org}`;
      eq(await proved(), false, 'the proof was for the old domain');
      await sql`UPDATE organizations SET official_domain = ${p.domain} WHERE id = ${org}`;
      reply = () => Response.json({ Status: 0, Answer: [] });
      await status(409, as(owner, 'POST', '/website-proof'));
      eq(await proved(), false);
      const words = `We teach ${run}.`;
      eq((await status(200, as(owner, 'PATCH', '/settings', { description: words }))).organization.description, words, 'the description can change after the review');
      eq((await status(200, call(null, 'GET', `/api/issuers/${org}`))).issuer.description, words);
      const shown = JSON.stringify((await status(200, call(null, 'GET', `/api/issuers/${org}`))));
      assert.ok(!shown.includes(p.recordValue.split('=')[1]));
    } finally {
      globalThis.fetch = real;
    }
  });

  await t('security overview: only what the team may see, each check once, inside the dates', async () => {
    const get = (who: any, q = '') => as(who, 'GET', `/security${q}`);
    const lagos = (ago: number) => new Date(Date.now() + 3_600_000 - ago * 86_400_000).toISOString().slice(0, 10);
    const all = (d: any) => (['url', 'qr', 'document'] as const).flatMap((k) => Object.values(d.checks[k]) as number[]).reduce((a, b) => a + b, 0);
    const before = await status(200, get(vic));
    eq(before.days.length, 30);
    eq(before.days.reduce((n: number, d: any) => n + d.checks, 0), all(before), 'the days add up to the total');
    eq(before.team.reduce((n: number, m: any) => n + m.checks, 0), all(before), 'so does the team');
    const add = (id: string, who: any, status_: string, risk: string, ago: number) => sql`INSERT INTO verifications (id, reference_id, owner_id, org_id, type, subject_title, risk_score, risk_classification, verification_status, summary, report_payload, created_at)
      VALUES (${id}, 'REF-TEST', ${who.id}, ${org}, 'qr', ${id}, 10, ${risk}, ${status_}, 'x', '{}'::jsonb, now() - make_interval(days => ${ago}))`;
    await sql`UPDATE organization_members SET share_checks_since = CASE WHEN user_id = ${ana.id} THEN now() - interval '60 days' END WHERE org_id = ${org}`;
    await add(`ver_s1${run}`, ana, 'HIGH RISK', 'Critical Risk', 0);
    await add(`ver_s2${run}`, ana, 'UNVERIFIED', 'Low Risk', 40);
    await add(`ver_s3${run}`, owner, 'SUSPICIOUS', 'Moderate Risk', 0);
    await sql`INSERT INTO issuer_verification_events (org_id, result, channel) VALUES (${org}, 'signature_valid', 'public'), (${org}, 'tampering_detected', 'app'), (${org}, 'signature_valid', 'test')`;
    const now = await status(200, get(vic));
    eq(now.checks.qr.dangerous, 1);
    eq(now.checks.qr.suspicious, 0, 'the owner does not share');
    assert.ok(now.flagged.some((f: any) => f.title === `ver_s1${run}` && f.outcome === 'dangerous') && !JSON.stringify(now).includes(`ver_s3${run}`));
    assert.deepEqual([now.ownDocuments.confirmed - before.ownDocuments.confirmed, now.ownDocuments.problem - before.ownDocuments.problem], [1, 1], 'tests do not count');
    const older = await status(200, get(vic, `?from=${lagos(45)}&to=${lagos(35)}`));
    assert.deepEqual([all(older), older.checks.qr.noAnswer, older.days.length], [1, 1, 11]);
    await sql`UPDATE organization_members SET share_checks_since = now() - interval '60 days' WHERE org_id = ${org} AND user_id = ${ana.id}`;
    const [item] = await sql`SELECT i.batch_id, i.position FROM link_batch_items i JOIN link_batches b ON b.id = i.batch_id WHERE b.org_id = ${org} AND i.verification_id = ${`ver_m1${run}`}`;
    const was = all(await status(200, get(vic)));
    await sql`UPDATE link_batch_items SET verification_id = ${`ver_s1${run}`} WHERE batch_id = ${item!.batch_id} AND position = ${item!.position}`;
    eq(all(await status(200, get(vic))), was - 1, 'a batch link that is also a shared check is one check');
    assert.ok(now.events.length > 0 && now.events.every((e: any) => e.actorEmail !== 'ChekueIT'));
    for (const q of ['?from=2026-02-31&to=2026-03-02', '?from=2026-05-02&to=2026-05-01', '?from=2024-01-01&to=2026-01-01', '?from=x&to=y']) await status(400, get(vic, q));
    await status(404, get(out));
  });

  await t('suspended: view and export still work, everything else is refused', async () => {
    const issuer = `/api/data/issuer/orgs/${org}`;
    await sql`UPDATE app_users SET developer_enabled = true WHERE id = ${owner.id}`;
    const p = await status(200, call(owner, 'POST', `/api/data/api-keys`, { name: 'Org key', environment: 'test', orgId: org }));
    const hers = await user('eve');
    await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${org}, ${hers.id}, 'e@example.com', 'analyst')`;
    await status(201, as(owner, 'POST', '/invites', { email: `test-out-${run}@example.com`, role: 'viewer' }));
    const [invite] = await sql`SELECT id FROM organization_invites WHERE org_id = ${org} AND email = ${`test-out-${run}@example.com`}`;
    await sql`UPDATE organizations SET verification_status = 'suspended' WHERE id = ${org}`;
    await Promise.all(['/home', '/records', '/team', '/settings', '/activity', '/checks', '/batches'].map((path) => status(200, as(owner, 'GET', path))));
    eq((await status(200, as(owner, 'GET', '/records'))).role, 'viewer', 'the page then offers no buttons');
    const csv = await fetchRaw(owner, 'GET', `${base}/records.csv`);
    eq(csv.status, 200);
    assert.match(await csv.text(), /Ada Obi 2/);
    eq((await status(200, call(owner, 'GET', issuer))).organization.role, 'viewer');
    const refused: Array<[string, string, unknown]> = [
      ['POST', '/records', rec(9)], ['POST', '/records/import', { rows: [rec(9)] }], ['PATCH', `/records/${first}`, { status: 'active' }], ['POST', '/batches', { urls: ['https://example.com'] }],
      ['POST', '/invites', { email: 'new@example.com', role: 'viewer' }], ['PATCH', `/members/${ana.id}`, { role: 'viewer' }], ['DELETE', `/members/${ana.id}`, undefined],
      ['PUT', '/public-check', { enabled: false }], ['PATCH', '/settings', { sector: 'Other' }], ['PUT', '/sharing', { enabled: true }],
    ];
    await Promise.all(refused.map(async ([m, path, b]) => eq((await status(403, as(owner, m, path, b))).code, 'org_suspended', `${m} ${path}`)));
    await Promise.all([['POST', '/profiles'], ['POST', '/keys'], ['PATCH', '/keys/x'], ['DELETE', '/profiles/x']].map(async ([m, path]) =>
      eq((await status(403, call(owner, m, `${issuer}${path}`, m === 'DELETE' ? undefined : {}))).code, 'org_suspended', `${m} issuer${path}`)));
    assert.notEqual((await call(out, 'POST', `${issuer}/keys`, {})).json.code, 'org_suspended', 'outsiders learn nothing');
    eq((await call(out, 'POST', `/api/data/org/invites/${invite.id}/accept`)).json.code, 'org_suspended');
    eq((await call(owner, 'POST', '/api/data/api-keys', { name: 'Org key 2', environment: 'test', orgId: org })).status, 403);
    const v1 = (m: string, path: string, b?: unknown) => fetchRaw(null, m, `/api/v1${path}`, b, { authorization: `Bearer ${p.rawSecret}` });
    eq((await v1('GET', '/verifications')).status, 200);
    const blocked = await v1('POST', '/verify/url', { url: 'https://example.com' });
    assert.deepEqual([blocked.status, ((await blocked.json()) as any).error.code], [403, 'ACCOUNT_SUSPENDED']);
    // About the person, not the organisation: stop sharing, and leave.
    await status(200, as(hers, 'PUT', '/sharing', { enabled: false }));
    await status(200, as(hers, 'DELETE', `/members/${hers.id}`));
    await sql`DELETE FROM organization_invites WHERE org_id = ${org} AND email = ${`test-out-${run}@example.com`}`;
    await sql`UPDATE organizations SET verification_status = 'verified' WHERE id = ${org}`;
  });

  await t('suspension: the owner can ask once, staff answer, a removed approval is final', async () => {
    const boss = await user('boss');
    await makeAdmin(boss, 'ADMIN');
    const ask = (u: User, message = 'We removed the forged certificates and changed our keys.') => as(u, 'POST', '/reinstatement', { message });
    const review = (decision: string, updatedAtIso?: string) => call(boss, 'POST', `/api/admin/organizations/${org}/review`, { decision, reason: 'Checked by the team', updatedAtIso });
    const settings = () => status(200, as(owner, 'GET', '/settings'));
    await status(409, ask(owner)); // not suspended
    await sql`UPDATE organizations SET verification_status = 'suspended' WHERE id = ${org}`;
    eq((await settings()).canAskReinstatement, true);
    await status(403, ask(ana));
    await status(404, ask(out));
    await status(400, ask(owner, 'Please'));
    await status(409, review('keep_suspended')); // nobody asked yet
    await status(200, ask(owner));
    await status(409, ask(owner));
    const s = await settings();
    assert.deepEqual([s.canAskReinstatement, s.organization.verificationStatus, !!s.organization.reinstatementRequestedAtIso], [false, 'suspended', true]);
    await status(403, as(owner, 'POST', '/records', rec(9))); // asking changes nothing by itself
    const waiting = await status(200, call(boss, 'GET', '/api/admin/organizations?reinstatement=1&limit=100'));
    eq(waiting.organizations.some((o: any) => o.id === org), true);
    await status(200, review('keep_suspended'));
    const no = await settings();
    assert.deepEqual([no.canAskReinstatement, no.organization.verificationStatus, no.organization.reinstatementRequestedAtIso], [true, 'suspended', undefined]);
    await status(200, ask(owner));
    const [o] = await sql`SELECT updated_at FROM organizations WHERE id = ${org}`;
    await status(200, review('reactivate', new Date(o.updated_at).toISOString()));
    const yes = await settings();
    assert.deepEqual([yes.organization.verificationStatus, yes.organization.reinstatementRequestedAtIso], ['verified', undefined]);
    await sql`UPDATE organizations SET verification_status = 'revoked' WHERE id = ${org}`;
    await status(409, ask(owner));
    await sql`UPDATE organizations SET verification_status = 'verified' WHERE id = ${org}`;
  });

  await t('a paused member is an outsider until the owner lets them back in', async () => {
    await sql`UPDATE app_users SET developer_enabled = true WHERE id = ${ana.id}`;
    const key = await status(200, call(ana, 'POST', '/api/data/api-keys', { name: 'Ana org key', environment: 'test', orgId: org }));
    const api = () => fetchRaw(null, 'GET', '/api/v1/verifications', undefined, { authorization: `Bearer ${key.rawSecret}` });
    eq((await api()).status, 200);
    const pause = (u: User, who: User, paused: boolean) => as(u, 'PATCH', `/members/${who.id}`, { paused });
    await status(403, pause(ana, vic, true));
    await status(409, pause(owner, owner, true));
    await status(200, pause(owner, ana, true));
    await Promise.all(['/home', '/records', '/team', '/settings', '/activity', '/checks', '/batches'].map((p) => status(404, as(ana, 'GET', p))));
    await status(404, as(ana, 'POST', '/records', rec(8)));
    await status(404, call(ana, 'GET', `/api/data/issuer/orgs/${org}`));
    const mine = await status(200, call(ana, 'GET', '/api/data/organizations'));
    assert.deepEqual([mine.organizations.length, mine.paused.map((o: any) => Object.keys(o).sort())], [0, [['id', 'name']]]);
    eq((await call(ana, 'POST', '/api/data/api-keys', { name: 'Another', environment: 'test', orgId: org })).status, 403);
    eq((await api()).status, 401, 'their organisation key stops');
    await status(200, as(ana, 'PUT', '/sharing', { enabled: false })); // about the person: still allowed
    const row = (await status(200, as(owner, 'GET', '/team'))).members.find((m: any) => m.userId === ana.id);
    assert.deepEqual([!!row.pausedAtIso, row.role], [true, 'analyst']);
    await status(200, pause(owner, ana, false));
    await status(200, as(ana, 'GET', '/home'));
    eq((await api()).status, 200);
    await status(200, call(ana, 'POST', `/api/data/api-keys/${key.record.id}/revoke`));
  });

  await t('ownership moves only when the new owner accepts, and there is always one owner', async () => {
    const offer = (u: User, to: User, confirmName = 'Test College') => as(u, 'POST', '/transfer', { userId: to.id, confirmName });
    const owners = async () => (await sql`SELECT m.user_id, o.owner_id FROM organization_members m JOIN organizations o ON o.id = m.org_id WHERE m.org_id = ${org} AND m.member_role = 'owner'`).map((r) => [r.user_id, r.owner_id]);
    const name = (await status(200, as(owner, 'GET', '/settings'))).organization;
    const typed = name.displayName || name.name;
    await status(403, offer(ana, vic, typed));
    await status(400, offer(owner, ana, 'Wrong'));
    await status(409, offer(owner, out, typed)); // not in the team
    await status(201, offer(owner, ana, typed));
    await status(409, offer(owner, vic, typed)); // one at a time
    assert.deepEqual(await owners(), [[owner.id, owner.id]]);
    await status(404, as(vic, 'POST', '/transfer/accept'));
    await status(404, as(out, 'POST', '/transfer/accept'));
    await status(200, as(ana, 'POST', '/transfer/decline'));
    await status(404, as(ana, 'POST', '/transfer/accept'));
    await status(201, offer(owner, ana, typed));
    await status(200, as(owner, 'DELETE', '/transfer'));
    await status(404, as(ana, 'POST', '/transfer/accept'));
    await status(201, offer(owner, ana, typed));
    await sql`UPDATE organization_transfers SET expires_at = now() - interval '1 minute' WHERE org_id = ${org} AND status = 'pending'`;
    await status(404, as(ana, 'POST', '/transfer/accept'));
    await status(201, offer(owner, ana, typed)); // an expired offer does not block a new one
    eq((await status(200, as(ana, 'GET', '/team'))).transfer.toUserId, ana.id);
    await status(200, as(ana, 'POST', '/transfer/accept'));
    assert.deepEqual(await owners(), [[ana.id, ana.id]]);
    await status(403, as(owner, 'PATCH', '/settings', { sector: 'Mine' }));
    eq((await status(200, as(owner, 'GET', '/team'))).role, 'analyst');
    // And back, so the checks below keep their owner.
    await status(201, offer(ana, owner, typed));
    await status(200, as(owner, 'POST', '/transfer/accept'));
    assert.deepEqual(await owners(), [[owner.id, owner.id]]);
  });

  await t('team: role change, removal, leaving, owner protected', async () => {
    await status(403, as(ana, 'PATCH', `/members/${vic.id}`, { role: 'analyst' }));
    await status(200, as(owner, 'PATCH', `/members/${vic.id}`, { role: 'analyst' }));
    await status(409, as(owner, 'PATCH', `/members/${owner.id}`, { role: 'viewer' }));
    await status(409, as(owner, 'DELETE', `/members/${owner.id}`));
    await status(403, as(ana, 'DELETE', `/members/${vic.id}`));
    await status(200, as(owner, 'DELETE', `/members/${vic.id}`));
    await status(404, as(vic, 'GET', '/records'));
    await status(200, as(ana, 'DELETE', `/members/${ana.id}`));
    await status(404, as(ana, 'GET', '/home'));
  });

  await t('home and activity reflect what happened', async () => {
    const h = await status(200, as(owner, 'GET', '/home'));
    assert.deepEqual([h.counts.activeRecords, h.counts.revokedRecords, h.counts.members], [2, 1, 1]);
    const a = await status(200, as(owner, 'GET', '/activity'));
    for (const x of ['ORG_MEMBER_JOINED', 'ORG_RECORDS_IMPORTED', 'AUTHORITATIVE_RECORD_REVOKED', 'ORG_MEMBER_REMOVED', 'ORG_MEMBER_LEFT']) assert.ok(a.items.some((i: any) => i.action === x), x);
  });
} finally {
  await sql`DELETE FROM usage_events WHERE user_id = ANY(${users})`;
  await sql`DELETE FROM usage_counters WHERE subject = ANY(${users.map((u) => `user:${u}`)})`;
  await sql`DELETE FROM email_log WHERE to_email LIKE ${`test-%-${run}@example.com`}`;
  await sql`DELETE FROM audit_logs WHERE org_id = ANY(${[org, other]})`;
  await sql`DELETE FROM organizations WHERE id = ANY(${[org, other]})`;
}
await finish();
