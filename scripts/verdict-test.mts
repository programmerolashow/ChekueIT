/**
 * What a verdict may and may not claim. No real network, database or AI: all are stubbed.
 *   npm run test:verdicts
 */
import assert from 'node:assert/strict';
import { CompactSign, exportJWK, generateKeyPair } from 'jose';

for (const k of ['GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'VIRUSTOTAL_API_KEY', 'GOOGLE_SAFE_BROWSING_API_KEY', 'URLHAUS_AUTH_KEY', 'VERYFI_API_KEY', 'VERYFI_CLIENT_ID', 'GEMINI_API_KEY']) delete process.env[k];
process.env.DATABASE_URL = 'postgresql://u:p@stub.example.neon.tech/db';

type Row = Record<string, unknown>;
type Page = { status?: number; location?: string; html?: string; fail?: boolean | string };
let web: Record<string, Page> = { '*': {} };
let feeds: { urlhaus?: unknown; urlhausHost?: unknown; phish?: string; vt?: unknown } = {};
let ai: Row | 'down' = {};
let rows: (query: string, params: string) => Row[] = () => [];

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const u = new URL(url);
  if (u.pathname === '/sql') {
    const b = JSON.parse(String(init!.body)) as { query: string; params: unknown[] };
    const out = rows(b.query, JSON.stringify(b.params));
    const names = out[0] ? Object.keys(out[0]) : [];
    return Response.json({
      command: 'SELECT',
      rowCount: out.length,
      fields: names.map((name) => ({ name, dataTypeID: out.some((r) => typeof r[name] === 'object' && r[name]) ? 3802 : 25 })),
      rows: out.map((r) => names.map((n) => (r[n] == null ? null : typeof r[n] === 'object' ? JSON.stringify(r[n]) : String(r[n])))),
    });
  }
  if (u.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.215.14' }] : [] });
  if (u.hostname === 'rdap.org') return Response.json({ events: [{ eventAction: 'registration', eventDate: '2015-01-01T00:00:00Z' }] });
  if (u.hostname === 'urlhaus-api.abuse.ch') return Response.json((u.pathname.includes('host') ? feeds.urlhausHost : feeds.urlhaus) ?? { query_status: 'no_results' });
  if (u.hostname === 'openphish.com') return new Response(feeds.phish ?? 'https://evil.example/x\n');
  if (u.hostname === 'www.virustotal.com') return Response.json(feeds.vt);
  if (url.includes('generativelanguage')) {
    if (ai === 'down') return new Response('{"error":{"code":503,"message":"x"}}', { status: 503 });
    return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(ai) }] } }] });
  }
  const s = web[url] ?? web['*'];
  if (!s) throw new Error(`Unexpected request: ${url}`);
  if (s.fail) throw new Error(typeof s.fail === 'string' ? s.fail : 'connect ECONNREFUSED');
  return new Response(s.location ? null : (s.html ?? '<title>x</title>'), {
    status: s.status ?? (s.location ? 302 : 200),
    headers: { 'content-type': 'text/html', ...(s.location ? { location: s.location } : {}) },
  });
}) as typeof fetch;
console.warn = console.error = () => {};

const { analyzeUrl } = await import('../src/server/urlAnalyzer.ts');
const { runThreatIntelligence, extractRegistrableDomain } = await import('../src/server/threatIntel.ts');
const { analyzeDocument } = await import('../src/server/documentAnalyzer.ts');
const { lookupAuthoritativeHash } = await import('../src/server/documentPipeline.ts');
const { normaliseIndicator } = await import('../src/server/community/indicators.ts');

let passed = 0;
let failed = 0;
const t = async (name: string, fn: () => Promise<void> | void) => {
  web = { '*': {} };
  feeds = {};
  ai = {};
  rows = () => [];
  for (const k of ['GEMINI_API_KEY', 'VIRUSTOTAL_API_KEY']) delete process.env[k];
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    failed++;
    process.stdout.write(`FAIL  ${name}: ${(e as Error).message.split('\n').slice(0, 4).join(' ')}\n`);
  }
};
const link = (rawInput: string, extra: object = {}) => analyzeUrl({ rawInput, ...extra } as Parameters<typeof analyzeUrl>[0]);
const scamHash = normaliseIndicator('domain', 'scamsite.com')!.hash;
const scamRow = { kind: 'domain', value_normalized: 'scamsite.com', status: 'confirmed', report_count: '9', distinct_reporters: '9', top_category: null };
const scamKnown = (q: string, p: string) => (q.includes('community_indicators') && p.includes(scamHash) ? [scamRow] : []);
const has = (r: { scoreFactors: Array<{ factor: string }> }, name: RegExp) => r.scoreFactors.some((f) => name.test(f.factor));

console.log('links');
await t('an ordinary website that could be read is SAFE INDICATORS', async () => {
  assert.equal((await link('https://plain-shop.com/')).verificationStatus, 'SAFE INDICATORS');
});
await t('a page that refuses to be read is not called safe', async () => {
  web = { '*': { status: 403 } };
  const r = await link('https://cloaked-two.com/');
  assert.equal(r.verificationStatus, 'UNVERIFIED');
  assert.match(JSON.stringify(r.destination!.limitations), /HTTP 403/);
});
await t('a website that is down is not called safe, or accused of a bad certificate', async () => {
  web = { '*': { fail: true } };
  const r = await link('https://down-three.com/');
  assert.equal(r.verificationStatus, 'UNVERIFIED');
  assert.ok(!r.tls.error);
});
await t('a bad certificate is still reported', async () => {
  web = { '*': { fail: 'unable to verify the first certificate' } };
  const r = await link('https://badcert-four.com/');
  assert.ok(r.tls.checked && !r.tls.valid);
});
await t('a confirmed scam is high risk by itself', async () => {
  rows = scamKnown;
  const r = await link('https://scamsite.com/');
  assert.equal(r.verificationStatus, 'HIGH RISK');
});
await t('a confirmed scam domain covers its subdomains', async () => {
  rows = scamKnown;
  assert.equal((await link('https://login.scamsite.com/')).verificationStatus, 'HIGH RISK');
});
await t('a link that passes through a confirmed scam is high risk', async () => {
  rows = scamKnown;
  web = { 'https://start-hop.com/': { location: 'https://scamsite.com/r' }, 'https://scamsite.com/r': { location: 'https://innocent-end.com/' }, 'https://innocent-end.com/': {}, '*': {} };
  assert.equal((await link('https://start-hop.com/')).verificationStatus, 'HIGH RISK');
});
await t('community reports that cannot be read are shown as not checked', async () => {
  rows = (q) => {
    if (q.includes('community_indicators')) throw new Error('database down');
    return [];
  };
  const r = await link('https://community-down.com/');
  assert.ok(r.threatIntel.some((x) => /community/i.test(x.provider) && x.status === 'unavailable'));
});
await t('an ordinary name in another alphabet is not suspicious', async () => {
  assert.equal((await link('https://xn--bcher-kva.de/')).verificationStatus, 'SAFE INDICATORS');
});
await t('look-alike letters count once', async () => {
  const r = await link('https://xn--pypal-4ve.com/');
  assert.ok(r.riskScore >= 20);
  assert.equal(r.scoreFactors.filter((f) => /Punycode|Homograph|Lookalike|Look-alike|Imitat|Impersonat/i.test(f.factor)).length, 1);
});
await t('the AI alone never makes a link suspicious, and never leaves it safe', async () => {
  process.env.GEMINI_API_KEY = 'stub';
  ai = { matchAssessment: 'deceptive_mismatch', explanation: 'AI says', credentialHarvestingRisk: false, additionalRiskPoints: 25, reasoning: 'AI', recommendations: [] };
  const r = await link('https://plain-ai1.com/', { intendedPurpose: 'School fees' });
  assert.ok(r.riskScore < 20, `scored ${r.riskScore}`);
  assert.equal(r.verificationStatus, 'UNVERIFIED');
});
await t('an AI outage adds no risk', async () => {
  process.env.GEMINI_API_KEY = 'stub';
  ai = 'down';
  const r = await link('https://plain-ai2.com/', { intendedPurpose: 'School fees' });
  assert.equal(r.riskScore, 0);
});
await t('evilbank.com is not bank.com', async () => {
  const r = await link('https://evilbank.com/', { intendedPurpose: 'pay', expectedDomain: 'https://www.bank.com/login' });
  assert.equal(r.contextMismatch!.matchAssessment, 'unverified_mismatch');
  assert.ok(has(r, /Mismatch/));
});
await t('a subdomain of the expected domain is a match', async () => {
  const r = await link('https://pay.bank-ok.com/', { intendedPurpose: 'pay', expectedDomain: 'bank-ok.com' });
  assert.equal(r.contextMismatch!.matchAssessment, 'aligned');
});

console.log('threat sources');
const status = async (host: string, provider: RegExp) => (await runThreatIntelligence(`https://${host}/`, host)).find((p) => provider.test(p.provider))!.status;
await t('an OpenPhish maintenance page is not a clean result', async () => {
  // A separate copy of the module, so the list loaded above is not reused.
  const fresh = (await import(`../src/server/threatIntel.ts${'?fresh'}`)) as typeof import('../src/server/threatIntel.ts');
  feeds = { phish: '<html>maintenance</html>' };
  assert.equal((await fresh.runThreatIntelligence('https://a0.com/', 'a0.com')).find((p) => /OpenPhish/.test(p.provider))!.status, 'unavailable');
});
await t('URLhaus errors and empty answers are not clean', async () => {
  feeds = { urlhaus: { query_status: 'invalid_url' } };
  assert.equal(await status('a1.com', /URLhaus/), 'unavailable');
  feeds = { urlhaus: {} };
  assert.equal(await status('a2.com', /URLhaus/), 'unavailable');
  feeds = { urlhausHost: {} };
  assert.equal(await status('a3.com', /URLhaus/), 'unknown');
  feeds = {};
  assert.equal(await status('a4.com', /URLhaus/), 'clean');
});
await t('VirusTotal without any opinion is not clean', async () => {
  process.env.VIRUSTOTAL_API_KEY = 'x';
  feeds = { vt: { data: { attributes: { last_analysis_stats: {} } } } };
  assert.equal(await status('a5.com', /VirusTotal/), 'unknown');
  feeds = { vt: { data: { attributes: { last_analysis_stats: { malicious: 0, suspicious: 0, harmless: 60, undetected: 10 } } } } };
  assert.equal(await status('a6.com', /VirusTotal/), 'clean');
});
await t('registered domains follow the public suffix list', () => {
  assert.equal(extractRegistrableDomain('www.greenfield.sch.ng'), 'greenfield.sch.ng');
});

console.log('documents');
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { extractable: true, crv: 'Ed25519' });
const jwk = await exportJWK(publicKey);
const signed = `CHKV1:${await new CompactSign(new TextEncoder().encode(JSON.stringify({ typ: 'receipt', ref: 'R-1', amount: '5000.00' }))).setProtectedHeader({ alg: 'EdDSA', kid: 'k1' }).sign(privateKey)}`;
const definition = {
  aliases: ['Demo Bank'],
  domains: [],
  fields: [
    { key: 'reference', label: 'Reference', aliases: [], required: true, signedClaim: 'ref' },
    { key: 'amount', label: 'Amount', aliases: [], required: true, signedClaim: 'amount' },
  ],
  variants: [],
  rules: [{ id: 'q', kind: 'signed_qr_required', severity: 'critical', description: '' }],
};
let register: Row[] = [];
let hasProfile = true;
let keyStatus = 'active';
const issuers = (q: string, p: string): Row[] =>
  q.includes('issuer_signing_keys')
    ? [{ alg: 'EdDSA', public_jwk: jwk, status: keyStatus, org_id: 'o1', org_name: 'Demo Bank', verification_status: 'verified' }]
    : q.includes('FROM issuer_profiles p JOIN')
    ? !hasProfile ? [] : [{ id: 'p1', org_id: 'o1', org_name: 'Demo Bank', name: 'Receipt', document_category: 'receipt', approved_version: '1', approved_definition: definition }]
    : q.includes('authoritative_records')
    ? register
    : scamKnown(q, p);
const record = { id: 'a', reference_number: 'X', issued_date: '2026-01-01', status: 'active', org_id: 'o1', org_name: 'Demo Bank', verification_status: 'verified' };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const reading = (o: Row = {}): Row => ({
  detectedCategory: 'Payment Receipt', ocrText: 'Demo Bank',
  extractedFields: [{ label: 'Reference', value: 'R-1', confidence: 'high' }, { label: 'Amount', value: '5000.00', confidence: 'high' }],
  inconsistencies: [], editingIndicators: [], embeddedUrls: [], aiRiskContribution: 0, forensicNotes: '', recommendedActions: [],
  matchAssessment: 'not_applicable', additionalRiskPoints: 0, reasoning: '', ...o,
});
const doc = async (answer: Row, extra: object = {}) => {
  process.env.GEMINI_API_KEY = 'stub';
  rows = issuers;
  ai = answer;
  return analyzeDocument({ fileName: 'a.png', mimeType: 'image/png', fileSizeBytes: 70, rawBase64: png, pageImagesBase64: [{ mimeType: 'image/png', data: png }], pageCount: 1, embeddedQrPayloads: [], inputBinding: 'exact_file', ...extra } as Parameters<typeof analyzeDocument>[0]);
};
const lookup = async (r: Row[]) => {
  rows = issuers;
  register = r;
  return lookupAuthoritativeHash('0'.repeat(64));
};
await t('a signed receipt whose details all match is VERIFIED', async () => {
  const r = await doc(reading(), { embeddedQrPayloads: [signed] });
  assert.equal(r.verificationStatus, 'VERIFIED');
});
await t('a signed amount that could not be compared is not VERIFIED', async () => {
  const r = await doc(reading({ extractedFields: [{ label: 'Reference', value: 'R-1', confidence: 'high' }], ocrText: 'Demo Bank N5,000,000' }), { embeddedQrPayloads: [signed] });
  assert.notEqual(r.verificationStatus, 'VERIFIED');
  assert.match(JSON.stringify(r.issuerVerification!.notVerified), /Amount/);
});
await t('a scam QR code is not hidden by a valid signature', async () => {
  const r = await doc(reading(), { embeddedQrPayloads: [signed, 'http://scamsite.com/'] });
  assert.equal(r.verificationStatus, 'HIGH RISK');
});
await t('a scam QR code is not hidden by a registry record', async () => {
  const r = await doc(reading(), { authoritativeMatch: await lookup([record]), embeddedQrPayloads: ['http://scamsite.com/'] });
  assert.equal(r.verificationStatus, 'HIGH RISK');
});
await t('a revoked document is high risk, even when the names are written differently', async () => {
  const r = await doc(reading(), { authoritativeMatch: await lookup([{ ...record, status: 'revoked', org_name: 'Demo Bank PLC' }]), embeddedQrPayloads: [signed] });
  assert.equal(r.verificationStatus, 'HIGH RISK');
  assert.match(r.summary, /revoked/i);
});
await t('a registry record is recognised when the names are written differently', async () => {
  const r = await doc(reading(), { authoritativeMatch: await lookup([{ ...record, org_name: 'Demo Bank PLC' }]) });
  assert.equal(r.issuerVerification!.result, 'issuer_confirmed');
  assert.equal(r.verificationStatus, 'VERIFIED');
});
await t('a register that cannot be read is said to be unread', async () => {
  rows = (q) => {
    if (q.includes('authoritative_records')) throw new Error('database down');
    return [];
  };
  const m = await lookupAuthoritativeHash('0'.repeat(64));
  assert.equal(m.lookupFailed, true);
  const r = await doc(reading({ ocrText: 'certificate' }), { authoritativeMatch: m });
  assert.match(JSON.stringify(r.limitations), /could not be read this time/);
});
await t('pages drawn in a browser cannot make a PDF VERIFIED', async () => {
  const pdf = { mimeType: 'application/pdf', rawBase64: Buffer.from('%PDF-1.4 other bytes').toString('base64'), inputBinding: 'client_rendered_pdf', pageCount: 9, embeddedQrPayloads: [signed] };
  const r = await doc(reading(), pdf);
  assert.notEqual(r.verificationStatus, 'VERIFIED');
  assert.match(JSON.stringify(r.limitations), /first 3 of 9 pages/);
  const known = await doc(reading(), { ...pdf, authoritativeMatch: await lookup([record]) });
  assert.equal(known.verificationStatus, 'VERIFIED');
});
await t('an issuer with a key but no profile: a genuine code is not called unknown, a bad one counts', async () => {
  hasProfile = false;
  register = [];
  try {
    const good = await doc(reading(), { embeddedQrPayloads: [signed] });
    assert.equal(good.issuerVerification!.result, 'inconclusive');
    assert.notEqual(good.verificationStatus, 'VERIFIED');
    assert.doesNotMatch(JSON.stringify(good), /not signed by any key/);
    const altered = await doc(reading(), { embeddedQrPayloads: [signed.slice(0, -6) + (signed.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA')] });
    assert.deepEqual([altered.issuerVerification!.result, altered.verificationStatus], ['tampering_detected', 'HIGH RISK']);
    keyStatus = 'revoked';
    const revoked = await doc(reading(), { embeddedQrPayloads: [signed] });
    assert.equal(revoked.issuerVerification!.result, 'issuer_verification_failed');
    assert.ok(revoked.riskScore >= good.riskScore + 40, `${good.riskScore} -> ${revoked.riskScore}`);
    keyStatus = 'retired';
    assert.equal((await doc(reading(), { embeddedQrPayloads: [signed] })).riskScore, good.riskScore);
  } finally {
    hasProfile = true;
    keyStatus = 'active';
  }
});
await t('checking the same file twice adds no risk', async () => {
  const once = await doc(reading({ ocrText: 'letter' }));
  const twice = await doc(reading({ ocrText: 'letter' }), { duplicateMatch: { detected: true, details: 'Seen before.' } });
  assert.equal(twice.riskScore, once.riskScore);
});
await t('a letter that mentions a bank is not a failed receipt', async () => {
  const r = await doc(reading({ detectedCategory: 'Letter', ocrText: 'I will pay through Demo Bank next week.', extractedFields: [] }), { claimedCategory: 'Letter' });
  assert.notEqual(r.issuerVerification?.result, 'issuer_verification_failed');
});
await t('a receipt without the signature its issuer always adds still fails', async () => {
  const r = await doc(reading());
  assert.equal(r.issuerVerification!.result, 'issuer_verification_failed');
});
await t('the AI alone never makes a document high risk', async () => {
  const bad = { title: 'Odd', description: 'Odd', severity: 'high' };
  const r = await doc(reading({ ocrText: 'letter', detectedCategory: 'Letter', extractedFields: [], inconsistencies: [bad, bad, bad, bad], editingIndicators: ['a', 'b', 'c', 'd'], aiRiskContribution: 100 }));
  assert.equal(r.verificationStatus, 'SUSPICIOUS');
  assert.ok(r.riskScore < 60, `scored ${r.riskScore}`);
});

console.log('PDF report');
const { buildVerificationReportPdfDoc } = await import('../src/lib/pdfExport.ts');
type AnyReport = Awaited<ReturnType<typeof doc>> | Awaited<ReturnType<typeof link>>;
const pdfText = (r: AnyReport, extra: object = {}) => {
  const d = buildVerificationReportPdfDoc({
    id: 'x', referenceId: r.referenceId, ownerUid: 'shared', type: 'sha256Hash' in r ? 'document' : 'url', subjectTitle: 'T', riskScore: r.riskScore,
    riskClassification: r.riskClassification, verificationStatus: r.verificationStatus, summary: r.summary, reportPayload: r, createdAtIso: r.timestamp, ...extra,
  } as Parameters<typeof buildVerificationReportPdfDoc>[0]);
  return (d.internal as unknown as { pages: string[][] }).pages.flat().join(' ');
};
await t('a document PDF carries its limits, every field and later warnings', async () => {
  const extractedFields = Array.from({ length: 15 }, (_, i) => ({ label: `Field${i}`, value: `value-${i}`, confidence: 'high' }));
  const r = await doc(reading({ extractedFields }), { mimeType: 'application/pdf', inputBinding: 'client_rendered_pdf', pageCount: 9 });
  const out = pdfText(r, { sharedIntegrity: 'legacy_unverified', sharedUpdate: 'issuer_revoked' });
  for (const want of [/could not confirm/, /first 3 of 9 pages/, /value-14/, /Integrity not verifiable/, /has revoked this document since/, /Pages rendered/]) assert.match(out, want);
});
await t('a link PDF carries its limits and when each source answered', async () => {
  const r = await link('https://pdf-limits.com/');
  const out = pdfText(r);
  assert.match(out, /could not confirm/);
  assert.ok(out.includes(new Date(r.threatIntel[0].checkedAt).toUTCString().slice(0, 16)));
});

console.log('shared links');
const { data: dataRoutes } = await import('../src/worker/dataRoutes.ts');
const shared = async (r: AnyReport, lookup: typeof rows) => {
  const row = { id: `shr_${'a'.repeat(32)}`, reference_id: r.referenceId, type: 'x', subject_title: 'T', risk_score: r.riskScore, risk_classification: r.riskClassification, verification_status: r.verificationStatus, summary: r.summary, report_payload: r, integrity: 'server_signed', original_created_at: r.timestamp };
  rows = (q, p) => (q.includes('shared_reports') ? [row] : lookup(q, p));
  const res = await dataRoutes.request(`/shared/${row.id}`);
  return ((await res.json()) as { report: { sharedUpdate: string | null; riskScore: number } }).report;
};
await t('a shared report says when the document was revoked later', async () => {
  const r = await doc(reading(), { authoritativeMatch: await lookup([record]) });
  assert.equal((await shared(r, issuers)).sharedUpdate, null);
  register = [{ ...record, status: 'revoked' }];
  const later = await shared(r, issuers);
  assert.equal(later.sharedUpdate, 'issuer_revoked');
  assert.equal(later.riskScore, r.riskScore); // the report itself is not rewritten
});
await t('a shared report says when the website was confirmed as a scam later', async () => {
  const r = await link('https://pay.scamsite.com/');
  assert.equal((await shared(r, () => [])).sharedUpdate, null);
  assert.equal((await shared(r, scamKnown)).sharedUpdate, 'confirmed_scam');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
