/**
 * Document intelligence (npm run test:docintel). No network: Veryfi and Gemini
 * are stubbed, so this checks ChekueIT's handling, not Veryfi's accuracy.
 */
import assert from 'node:assert/strict';

for (const k of ['DATABASE_URL', 'VIRUSTOTAL_API_KEY', 'GOOGLE_SAFE_BROWSING_API_KEY', 'URLHAUS_AUTH_KEY', 'VERYFI_USERNAME', 'VERYFI_ENVIRONMENT_URL']) delete process.env[k];
process.env.GEMINI_API_KEY = 'test';
process.env.VERYFI_CLIENT_ID = 'cid';
process.env.VERYFI_API_KEY = 'secret-key';
const { analyzeDocument } = await import('../src/server/documentAnalyzer.ts');
const { amounts, isFinancialDocument, runDocumentIntelligence } = await import('../src/server/docintel/index.ts');
const { readVeryfiDocument, veryfiBase } = await import('../src/server/docintel/veryfi.ts');
const { documentResult } = await import('../src/server/apiResults.ts');

let passed = 0;
const t = async (name: string, fn: () => void | Promise<void>) => {
  try {
    await fn();
    passed++;
  } catch (e) {
    console.error(`FAIL ${name}\n`, e);
    process.exitCode = 1;
  }
};

type Call = { method: string; url: string; headers: Headers; body?: unknown };
let calls: Call[] = [];
let veryfiReply: () => Response = () => Response.json({ id: 1, meta: {} });
let deleteStatus = 200;
let gemini: Record<string, unknown> = {};
const geminiDoc = (over: Record<string, unknown> = {}) => ({
  detectedCategory: 'Payment Receipt', ocrText: 'OPay Transfer successful ₦25,000.00 Ref 100004241225 Amina Bello', extractedFields: [], inconsistencies: [],
  editingIndicators: [], embeddedUrls: [], aiRiskContribution: 0, forensicNotes: '', recommendedActions: [], ...over,
});
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = input instanceof Request ? input : null;
  const url = req ? req.url : String(input);
  if (url.includes('generativelanguage')) return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(gemini) }] } }] });
  if (!url.startsWith('https://api.veryfi.com/')) throw new Error(`unexpected request ${url}`);
  const method = init?.method ?? 'GET';
  calls.push({ method, url, headers: new Headers(init?.headers), body: init?.body });
  return method === 'DELETE' ? new Response('{}', { status: deleteStatus }) : veryfiReply();
}) as typeof fetch;

const quiet = console.error;
const logs: string[] = [];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64').toString('base64');
const run = async (over: Record<string, unknown> = {}) => {
  calls = [];
  console.error = (...a: unknown[]) => void logs.push(a.join(' '));
  try {
    return await analyzeDocument({ fileName: 'amina-bello-receipt.png', mimeType: 'image/png', fileSizeBytes: 70, rawBase64: png, pageImagesBase64: [{ mimeType: 'image/png', data: png }], pageCount: 1, embeddedQrPayloads: [], documentIntelligence: true, ...over });
  } finally {
    console.error = quiet;
  }
};
const receipt = (fraud?: unknown) => ({
  id: 4411, document_type: { value: 'receipt', score: 0.9 }, vendor: { name: 'OPay', raw_name: 'OPay Digital Services' }, total: 25000, currency_code: 'NGN', date: '2026-12-25 09:14:00',
  document_reference_number: '100004241225', bill_to: { name: 'Amina Bello' }, meta: { ...(fraud ? { fraud } : {}) },
});

await t('only money documents are sent out', () => {
  for (const c of ['Payment Receipt', 'Bank transaction receipt', 'POS slip', 'Invoice', 'purchase_order', 'Utility Bill']) assert.ok(isFinancialDocument(c), c);
  for (const c of [undefined, '', 'Degree Certificate', 'National ID card', 'Employment Letter', 'Billboard', 'Position paper']) assert.ok(!isFinancialDocument(c), String(c));
});
await t('credentials only ever go to veryfi.com over HTTPS', () => {
  for (const bad of ['http://api.veryfi.com/', 'https://veryfi.com.evil.example/', 'https://evil.example/veryfi.com', 'nonsense']) {
    process.env.VERYFI_ENVIRONMENT_URL = bad;
    assert.equal(veryfiBase(), 'https://api.veryfi.com/api/v8/partner/documents');
  }
  process.env.VERYFI_ENVIRONMENT_URL = 'https://api.veryfi.com/api/v8/partner/documents/';
  assert.equal(veryfiBase(), 'https://api.veryfi.com/api/v8/partner/documents');
  delete process.env.VERYFI_ENVIRONMENT_URL;
});
await t('reads values in both shapes; no fraud block means not checked', () => {
  const r = readVeryfiDocument(receipt());
  assert.equal(r.fraudAnalysis, 'not_included');
  assert.deepEqual(r.signals, []);
  assert.equal(r.fields.find((f) => f.key === 'document_type')?.value, 'receipt');
  assert.equal(r.fields.find((f) => f.key === 'amount')?.value, '25000');
  assert.equal(r.fields.find((f) => f.key === 'provider')?.value, 'OPay Digital Services');
  assert.deepEqual(readVeryfiDocument(null), { fields: [], fraudAnalysis: 'not_included', signals: [] });
});
await t('tampering counts, screenshots and account-wide history do not, and the total is capped', () => {
  const normal = readVeryfiDocument(receipt({ types: ['screenshot', 'digital background', 'LCD photo', 'generated document', 'duplicate', 'high velocity', 'something new'] }));
  assert.ok(normal.signals.every((s) => s.kind === 'context' && s.impact === 0));
  assert.ok(!normal.signals.some((s) => /duplicate|velocity/i.test(s.title)));
  assert.equal(normal.signals.filter((s) => s.title === 'Screenshot').length, 1);
  const bad = readVeryfiDocument(receipt({ types: ['digital tampering', 'fraudulent image', 'ai generated'], digital_tampering_fields: ['total'] }));
  assert.equal(bad.signals.reduce((n, s) => n + s.impact, 0), 45);
  assert.match(bad.signals[0].detail, /total/);
});
await t('a receipt is read, compared and deleted, and the user name of the file is not sent', async () => {
  gemini = geminiDoc();
  veryfiReply = () => Response.json(receipt({ types: [] }), { status: 201 });
  const r = await run({ claimedCategory: 'Receipt' });
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'DELETE']);
  assert.equal(calls[1].url, 'https://api.veryfi.com/api/v8/partner/documents/4411');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer secret-key');
  assert.equal(calls[0].headers.get('client-id'), 'cid');
  assert.ok(calls[0].headers.get('idempotency-key'));
  assert.equal(((calls[0].body as FormData).get('file') as File).name, 'document.png');
  assert.equal(r.documentIntelligence?.status, 'completed');
  assert.deepEqual(r.documentIntelligence?.comparison.map((c) => c.agrees), [true, true]);
  assert.equal(r.verificationStatus, 'UNVERIFIED'); // a successful reading never proves anything
  assert.match(r.recommendedActions.join(' '), /does not prove the money arrived/);
});
await t('a different amount is shown but is not evidence of fraud', async () => {
  veryfiReply = () => Response.json({ ...receipt({ types: [] }), total: 250000 });
  const r = await run({ claimedCategory: 'Receipt' });
  assert.equal(r.documentIntelligence?.comparison.find((c) => c.label === 'Amount')?.agrees, false);
  assert.ok(!r.scoreFactors.some((f) => f.category === 'Document Intelligence'));
});
await t('reported editing makes the result suspicious, never high risk by itself', async () => {
  veryfiReply = () => Response.json(receipt({ types: ['digital tampering', 'fraudulent image', 'ai generated'], digital_tampering_fields: ['total'] }));
  const r = await run({ claimedCategory: 'Receipt' });
  assert.equal(r.verificationStatus, 'SUSPICIOUS');
  assert.ok(r.riskScore < 60);
  const api = documentResult(r);
  assert.equal((api.details as { document_intelligence: { fraud_analysis: string } }).document_intelligence.fraud_analysis, 'included');
  assert.ok(!JSON.stringify(api).includes('secret-key'));
});
await t('certificates are never sent; a receipt Gemini recognises is', async () => {
  veryfiReply = () => Response.json(receipt());
  gemini = geminiDoc({ detectedCategory: 'Degree Certificate' });
  const cert = await run({ claimedCategory: 'Certificate' });
  assert.equal(calls.length, 0);
  assert.equal(cert.documentIntelligence, undefined);
  assert.ok(!/money arrived/.test(cert.recommendedActions.join(' ')));
  gemini = geminiDoc();
  await run();
  assert.equal(calls.length, 2);
});
await t('switched off: nothing is sent', async () => {
  const r = await run({ claimedCategory: 'Receipt', documentIntelligence: false });
  assert.equal(calls.length, 0);
  assert.equal(r.documentIntelligence, undefined);
});
await t('errors never break the check, change the score or claim a result', async () => {
  const base = (await run({ claimedCategory: 'Receipt', documentIntelligence: false })).riskScore;
  for (const reply of [() => new Response('no', { status: 401 }), () => new Response('Amina Bello', { status: 503 }), () => new Response('<html>'), () => Response.json({ hello: 1 })]) {
    veryfiReply = reply;
    const r = await run({ claimedCategory: 'Receipt' });
    assert.equal(r.documentIntelligence?.status, 'failed');
    assert.equal(r.riskScore, base);
  }
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1); // an unexpected body is not retried
});
await t('a busy answer is retried once with the same key', async () => {
  let n = 0;
  veryfiReply = () => (n++ ? Response.json(receipt()) : new Response('', { status: 503 }));
  const r = await run({ claimedCategory: 'Receipt' });
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].headers.get('idempotency-key'), posts[1].headers.get('idempotency-key'));
  assert.equal(r.documentIntelligence?.status, 'completed');
});
await t('a failed delete is reported', async () => {
  deleteStatus = 500;
  veryfiReply = () => Response.json(receipt());
  const r = await run({ claimedCategory: 'Receipt' });
  deleteStatus = 200;
  assert.match(r.documentIntelligence!.limitations.join(' '), /could not be deleted/);
});
await t('not set up is said plainly; logs hold no document text or key', async () => {
  delete process.env.VERYFI_API_KEY;
  const r = await runDocumentIntelligence({ bytes: new Uint8Array([1]), mimeType: 'image/png' });
  assert.equal(r.status, 'unavailable');
  assert.ok(logs.length > 0);
  assert.ok(!/Amina|25000|secret-key/.test(logs.join('\n')));
});
await t('amounts written the way other countries write them', () => {
  for (const [a, n] of [['1,234.56', 1234.56], ['1.234,56', 1234.56], ['1 234,56 €', 1234.56], ["CHF 1'234.50", 1234.5], ['₹1,23,456.00', 123456], ['12,50', 12.5], ['250,000', 250000], ['250.000', 250000], ['1.234.567', 1234567], ['5000', 5000]] as const) assert.ok(amounts(a).includes(n), `${a}: ${amounts(a)}`);
  assert.ok(!amounts('1,234.56').includes(123456) && !amounts('12,50').includes(1250));
});
console.log(`${passed} document intelligence tests passed`);
