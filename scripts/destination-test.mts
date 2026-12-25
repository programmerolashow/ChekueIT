/**
 * ChekueIT Destination Intelligence tests. No real network: DNS and pages are stubbed.
 *   npm run test:destination
 */
import assert from 'node:assert/strict';
import { buildDestination, explainFindings, openPolicyFor, redactForSharing, redactText, safeHref, UNRESOLVED_TEXT } from '../src/shared/destination.ts';
import { brandInPath, findOfficialDestination, matchOrganisation, ownerOf } from '../src/server/destination/official.ts';
import { detectIntent, linksForIntent, type FetchedPage } from '../src/server/destination/officialPages.ts';
import { inspectHead } from '../src/server/destination/pageHead.ts';
import { KNOWN_BRANDS, type KnownBrand } from '../src/server/identity/lookalike.ts';
import { emvCrc, parseQrPayload } from '../src/server/qrPayload.ts';
import { signReport, verifyReportSignature } from '../src/server/reportIntegrity.ts';
import { groundLinks, linkCard, sentryTurn } from '../src/server/assistant/sentry.ts';
import { analyzeUrl } from '../src/server/urlAnalyzer.ts';
import type { UrlAnalysisReport } from '../src/types/security.ts';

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

/* -------------------------------------------------- Fake web and DNS */
for (const k of ['GEMINI_API_KEY', 'VIRUSTOTAL_API_KEY', 'GOOGLE_SAFE_BROWSING_API_KEY', 'URLHAUS_AUTH_KEY', 'DATABASE_URL']) delete process.env[k];
type Site = { status?: number; location?: string; html?: string; fail?: boolean };
let web: Record<string, Site> = {};
let dns: Record<string, string[]> = {};
const opened: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  const u = new URL(url);
  if (u.hostname === 'cloudflare-dns.com') {
    const type = u.searchParams.get('type');
    const ips = type === 'A' ? (dns[u.searchParams.get('name')!] ?? []) : [];
    return Response.json({ Status: ips.length ? 0 : 3, Answer: ips.map((data) => ({ type: 1, data })) });
  }
  const s = web[url];
  if (!s) return new Response('unavailable', { status: 503 });
  opened.push(url);
  if (s.fail) throw new Error('connection failed');
  return new Response(s.location ? null : (s.html ?? '<title>Page</title>'), { status: s.status ?? (s.location ? 302 : 200), headers: { 'content-type': 'text/html', ...(s.location ? { location: s.location } : {}) } });
}) as typeof fetch;
const PUB = ['93.184.215.14'];
const run = (rawInput: string, extra: object = {}) => analyzeUrl({ rawInput, ...extra } as Parameters<typeof analyzeUrl>[0]);

/* --------------------------------------------------- Link destinations */
web = {
  'https://good.example-site.com/': { html: '<title>Good &amp; Co</title><meta name="description" content="A shop"><meta property="og:site_name" content="Good">' },
  'https://bit.ly/abc': { location: 'https://hop.example-hop.com/x' },
  'https://hop.example-hop.com/x': { location: 'http://end.example-end.com/y' },
  'http://end.example-end.com/y': { html: '<title>End</title>' },
  'https://loop.example-loop.com/a': { location: '/b' },
  'https://loop.example-loop.com/b': { location: '/a' },
  'https://self.example-loop.com/': { location: '/' },
  'https://down.example-site.com/': { fail: true },
  'https://sneaky.example-site.com/': { location: 'http://169.254.169.254/latest/meta-data' },
  'https://refresh.example-site.com/': { html: '<meta http-equiv="refresh" content="0; url=https://other.example-end.com/go">' },
};
for (let i = 0; i < 8; i++) web[`https://long.example-loop.com/${i}`] = { location: `/${i + 1}` };
dns = Object.fromEntries(['good.example-site.com', 'bit.ly', 'hop.example-hop.com', 'end.example-end.com', 'loop.example-loop.com', 'self.example-loop.com', 'down.example-site.com', 'sneaky.example-site.com', 'refresh.example-site.com', 'long.example-loop.com'].map((h) => [h, PUB]));
dns['rebind.example-site.com'] = ['93.184.215.14', '10.0.0.5'];

await t('legitimate site resolves with a preview', async () => {
  const d = (await run('good.example-site.com')).destination!;
  assert.equal(d.resolution, 'resolved');
  assert.equal(d.domain, 'good.example-site.com');
  assert.equal(d.preview?.title, 'Good & Co');
  assert.equal(d.preview?.description, 'A shop');
  assert.equal(d.preview?.siteName, 'Good');
  assert.equal(d.domainRecord?.available, false);
  assert.ok(d.limitations.some((l) => l.includes('not evidence of fraud')));
});
await t('too few threat sources never opens freely', async () => assert.equal((await run('good.example-site.com')).destination!.openPolicy, 'acknowledge'));
await t('shortener with several redirects', async () => {
  const r = await run('https://bit.ly/abc');
  const d = r.destination!;
  assert.equal(r.inputUrl, 'https://bit.ly/abc');
  assert.equal(d.resolvedUrl, 'http://end.example-end.com/y');
  assert.equal(d.redirectCount, 2);
  const codes = d.redirectFlags.map((f) => f.code);
  for (const c of ['shortener', 'cross_domain', 'https_downgrade']) assert.ok(codes.includes(c as never), c);
});
await t('redirect loop has no destination', async () => {
  const d = (await run('https://loop.example-loop.com/a')).destination!;
  assert.equal(d.resolution, 'redirect_loop');
  assert.equal(d.resolvedUrl, null);
  assert.equal(d.domain, null);
  assert.ok(d.resolutionText.startsWith(UNRESOLVED_TEXT));
});
await t('page redirecting to itself is a loop', async () => assert.equal((await run('https://self.example-loop.com/')).destination!.resolution, 'redirect_loop'));
await t('redirect limit has no destination', async () => {
  const d = (await run('https://long.example-loop.com/0')).destination!;
  assert.equal(d.resolution, 'too_many_redirects');
  assert.equal(d.resolvedUrl, null);
});
await t('unreachable and unregistered sites have no destination', async () => {
  assert.equal((await run('https://down.example-site.com/')).destination!.resolution, 'not_reached');
  assert.equal((await run('https://nowhere.example-gone.com/')).destination!.resolution, 'not_reached');
});
await t('invalid link', async () => assert.equal((await run('http://exa mple.com:99999/')).destination!.openPolicy, 'blocked'));
await t('page refresh is reported, not followed', async () => {
  const f = (await run('https://refresh.example-site.com/')).destination!.redirectFlags.find((x) => x.code === 'page_redirect');
  assert.ok(f?.text.includes('other.example-end.com'));
});
for (const target of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://[::ffff:7f00:1]/', 'http://2130706433/', 'http://169.254.169.254/', 'http://metadata.google.internal/', 'https://rebind.example-site.com/', 'https://sneaky.example-site.com/']) {
  await t(`blocked: ${target}`, async () => {
    opened.length = 0;
    const d = (await run(target)).destination!;
    assert.equal(d.resolution, 'blocked');
    assert.equal(d.openPolicy, 'blocked');
    assert.equal(d.resolvedUrl, null);
    assert.ok(opened.every((u) => u === 'https://sneaky.example-site.com/'), opened.join());
  });
}

/* -------------------------------------------------------- Open policy */
const base = { payloadType: 'url' as const, verificationStatus: 'SAFE INDICATORS' as const, riskScore: 0, threatIntel: [], ssrfBlocked: false };
await t('open policy', () => {
  assert.equal(openPolicyFor(base, 'resolved'), 'open');
  assert.equal(openPolicyFor(base, 'too_many_redirects'), 'acknowledge');
  assert.equal(openPolicyFor({ ...base, verificationStatus: 'SUSPICIOUS', riskScore: 30 }, 'resolved'), 'acknowledge');
  assert.equal(openPolicyFor({ ...base, verificationStatus: 'HIGH RISK', riskScore: 70 }, 'resolved'), 'blocked');
  assert.equal(openPolicyFor({ ...base, threatIntel: [{ provider: 'x', configured: true, status: 'malicious', details: '', checkedAt: '' }] }, 'resolved'), 'blocked');
});
await t('only web addresses become links', () => {
  assert.equal(safeHref('javascript:alert(1)'), null);
  assert.equal(safeHref('data:text/html,x'), null);
  assert.equal(safeHref('https://a.com'), 'https://a.com/');
});

/* ------------------------------------------------- Official websites */
const org: KnownBrand = { name: 'Kobokash', tokens: ['kobokash'], domains: ['kobokash.com', 'kobokash.ng'], category: 'fintech', verified: true, verifiedAt: '2026-12-01T00:00:00.000Z' };
const home = `<a href="/news/how-to-login-safely-and-protect-your-account-from-scammers">How to login safely and protect your account from scammers</a>
<a href="https://evil.top/login">Login</a><a href="http://app.kobokash.com/login">Login</a><a class="b" href="https://app.kobokash.com/signin">Sign in</a><a href="/pay">Pay a bill</a>`;
const page = (state: FetchedPage['state'], url: string, html = ''): FetchedPage => ({ state, url, html });
const deps = (over: Record<string, FetchedPage> = {}, live = true) => ({
  useCache: false,
  resolves: async () => live,
  fetchPage: async (url: string) => over[url] ?? (url === 'https://kobokash.com/' ? page('ok', url, home) : url === 'https://app.kobokash.com/signin' ? page('ok', url) : page('unavailable', url)),
});
const q = { destinationHost: 'kobokash-login.top', checkedUrl: 'https://kobokash-login.top/secure', lookalike: { brand: 'Kobokash' } };

await t('verified organisation: exact sign-in page from its own homepage', async () => {
  const o = (await findOfficialDestination(q, [org], deps()))!;
  assert.equal(o.page?.url, 'https://app.kobokash.com/signin');
  assert.equal(o.source, 'verified_organisation');
  assert.equal(o.verifiedAt, org.verifiedAt);
  assert.deepEqual(o.otherWebsites, ['https://kobokash.ng/']);
  assert.equal(o.pageNote, null);
});
await t('exact page not verified: homepage, and says so', async () => {
  const o = (await findOfficialDestination(q, [org], deps({ 'https://app.kobokash.com/signin': page('left_domain', '') })))!;
  assert.equal(o.page, null);
  assert.equal(o.url, 'https://kobokash.com/');
  assert.match(o.pageNote!, /could not verify the exact sign-in page/);
});
await t('homepage that blocks inspection: homepage only, evidence says so', async () => {
  const o = (await findOfficialDestination(q, [org], deps({ 'https://kobokash.com/': page('unavailable', '') })))!;
  assert.equal(o.page, null);
  assert.ok(o.evidence.some((e) => e.includes('did not let ChekueIT open it')));
});
await t('official domain that is dead or now leaves its domain is not offered', async () => {
  assert.equal(await findOfficialDestination(q, [org], deps({}, false)), null);
  assert.equal(await findOfficialDestination(q, [org], deps({ 'https://kobokash.com/': page('left_domain', '') })), null);
});
await t('unverified organisation gets no suggestion', async () => assert.equal(await findOfficialDestination(q, [], deps()), null));
await t('several possible organisations: none chosen', () => assert.equal(matchOrganisation({ destinationHost: 'x.top', checkedUrl: 'https://x.top', intendedPurpose: 'Pay GTBank or Access Bank' }, []), null));
await t('user purpose and expected domain', () => {
  assert.equal(matchOrganisation({ destinationHost: 'x.top', checkedUrl: '', intendedPurpose: 'GTBank login' }, [])?.brand.name, 'GTBank');
  assert.equal(matchOrganisation({ destinationHost: 'x.top', checkedUrl: '', expectedDomain: 'https://www.gtbank.com/x' }, [])?.brand.name, 'GTBank');
  assert.equal(matchOrganisation({ destinationHost: 'x.top', checkedUrl: '', expectedDomain: 'gtbank-help.top' }, []), null);
  assert.equal(matchOrganisation({ destinationHost: 'www.gtbank.com', checkedUrl: '', intendedPurpose: 'GTBank login' }, []), null);
});
await t('names match whole words only', () => assert.equal(matchOrganisation({ destinationHost: 'x.top', checkedUrl: '', intendedPurpose: 'pineapples' }, []), null));
await t('AI-written candidate is never used', () => {
  const r = { ...(risky('https://x.top/')), aiReasoning: 'The official site is https://gtbank-official.top', recommendedActions: ['Visit https://gtbank-official.top'] };
  const d = buildDestination(r);
  assert.equal(d.official, null);
  assert.equal(d.officialStatus, 'none_found');
  assert.ok(!JSON.stringify(d).includes('gtbank-official'));
});
await t('links: own HTTPS pages only', () => {
  assert.deepEqual(linksForIntent(home, 'https://kobokash.com/', org.domains, 'login'), [{ url: 'https://app.kobokash.com/signin', linkText: 'Sign in' }]);
});
await t('links: staff, admin and mislabelled pages are skipped', () => {
  const h = '<a href="/Admin/Login">Admin login</a><a href="/evals/login.php">Staff Peer Review</a><a href="/login.php">Our history</a><a href="https://portal.kobokash.com">Portal</a>';
  assert.deepEqual(linksForIntent(h, 'https://kobokash.com/', org.domains, 'login').map((x) => x.url), ['https://portal.kobokash.com/']);
});
await t('several matching official pages are all offered', async () => {
  const two = '<a href="/personal">Personal login</a><a href="/business">Business login</a>';
  const o = (await findOfficialDestination(q, [org], deps({ 'https://kobokash.com/': page('ok', 'https://kobokash.com/', two), 'https://kobokash.com/personal': page('ok', 'https://kobokash.com/personal'), 'https://kobokash.com/business': page('ok', 'https://kobokash.com/business') })))!;
  assert.equal(o.page?.linkText, 'Personal login');
  assert.deepEqual(o.otherPages, [{ url: 'https://kobokash.com/business', linkText: 'Business login' }]);
});
await t('intent detection', () => {
  assert.equal(detectIntent({ url: 'https://x.top/gtbank/InternetBanking' }), 'login');
  assert.equal(detectIntent({ url: 'https://x.top/display' }), null);
  assert.equal(detectIntent({ url: 'https://x.top/', purpose: 'Pay school fees' }), 'payment');
  assert.equal(detectIntent({ url: 'https://x.top/', hasPasswordField: true }), 'login');
});
await t('organisation address in another site path', () => {
  assert.equal(brandInPath('https://evil.top/www.gtbank.com/login', [])?.name, 'GTBank');
  assert.equal(brandInPath('https://www.gtbank.com/gtbank.com', []), null);
  assert.equal(brandInPath('https://news.site/gtbank-results', []), null);
});
await t('domain ownership', () => {
  assert.equal(ownerOf('ibank.gtbank.com', [])?.organisation, 'GTBank');
  assert.equal(ownerOf('notgtbank.com', []), null);
});
await t('built-in domains are plain hostnames', () => {
  for (const b of KNOWN_BRANDS) for (const d of b.domains) assert.match(d, /^[a-z0-9.-]+\.[a-z]{2,}$/);
});
await t('look-alike end to end', async () => {
  dns['gtbank-login.top'] = PUB;
  dns['gtbank.com'] = PUB;
  web['https://gtbank-login.top/'] = { html: '<title>GTBank</title><input type="password">' };
  web['https://gtbank.com/'] = { html: '<a href="https://ibank.gtbank.com/login">Internet Banking</a>' };
  web['https://ibank.gtbank.com/login'] = {};
  dns['ibank.gtbank.com'] = PUB;
  const r = await run('https://gtbank-login.top/');
  assert.equal(r.destination!.official?.page?.url, 'https://ibank.gtbank.com/login');
  assert.ok(explainFindings(r.scoreFactors).every((f) => f.strength === 'warning'), 'signs are not presented as confirmed');
});
await t('internationalised look-alike', async () => {
  dns['xn--gtbnk-6ve.com'] = PUB;
  web['https://xn--gtbnk-6ve.com/'] = {};
  assert.equal((await run('https://gtbаnk.com/')).destination!.official?.organisation, 'GTBank');
});

/* ------------------------------------------------------------ QR codes */
const tlv = (tag: string, v: string) => `${tag}${String(v.length).padStart(2, '0')}${v}`;
const body = tlv('00', '01') + tlv('26', tlv('00', 'NG.COM.NIBSS') + tlv('01', 'S0001')) + tlv('53', '840') + tlv('58', 'NG') + tlv('59', 'Ada Shop') + tlv('62', tlv('05', 'INV-9')) + '6304';
await t('payment details', () => {
  const p = parseQrPayload(body + emvCrc(body));
  const f = (l: string) => p.fields.find((x) => x.label === l)?.value;
  assert.equal(f('Payment provider'), 'NG.COM.NIBSS');
  assert.equal(f('Merchant ID'), 'S0001');
  assert.equal(f('Payment reference'), 'INV-9');
  assert.ok(p.notes.some((n) => n.includes('other than naira')));
  assert.ok(p.notes.some((n) => n.includes('has not verified the recipient')));
});
for (const [name, raw, type] of [['payment', body + emvCrc(body), 'payment'], ['Wi-Fi', 'WIFI:T:WPA;S:Cafe;P:secret123;;', 'wifi'], ['text', 'hello there', 'text'], ['broken payment', '000201xx', 'text'], ['phone', 'tel:+2348012345678', 'phone'], ['unknown', 'geo:6.5,3.3', 'text']] as const) {
  await t(`QR ${name} cannot be opened`, async () => {
    const d = (await run(raw)).destination!;
    assert.equal(d.type, type);
    assert.equal(d.openPolicy, 'not_applicable');
    assert.equal(d.resolvedUrl, null);
  });
}

/* ------------------------------------------------------------- Privacy */
function risky(url: string): UrlAnalysisReport {
  return {
    referenceId: 'R', timestamp: '2026-12-25T10:00:00.000Z', inputUrl: url, finalUrl: url, destinationDomain: new URL(url).hostname, payloadType: 'url', riskScore: 70, riskClassification: 'High Risk',
    verificationStatus: 'HIGH RISK', summary: 's', ssrfBlocked: false, redirectChain: [{ step: 1, url, statusCode: 200, host: new URL(url).hostname }], tls: { checked: true, valid: true },
    forensics: { isShortener: false, hasPunycode: false, hasUnicodeHomoglyph: false, hasIpLiteral: false, hasCredentialAtSymbol: false, subdomainCount: 0, suspiciousTld: false, suspiciousParams: [], usesHttps: true, sensitiveInputSignals: [], externalFormActions: [] },
    threatIntel: [], scoreFactors: [], recommendedActions: [],
  };
}
await t('public copies hide tokens and keep a valid signature', () => {
  const secret = 'https://ada:pw123@x.top/reset/a8f7d6c5b4a39281706f5e4d3c2b1a00?token=abc123&email=ada%40x.com#frag99';
  const r = risky(secret);
  r.destination = buildDestination(r);
  const pub = signReport(redactForSharing(r));
  const s = JSON.stringify(pub);
  for (const leak of ['pw123', 'abc123', 'ada%40', 'a8f7d6c5', 'frag99']) assert.ok(!s.includes(leak), leak);
  assert.ok(s.includes('x.top/reset/'));
  assert.ok(verifyReportSignature(pub));
});
await t('text redaction', () => {
  assert.equal(redactText('see site.com/reset?token=abc now'), 'see site.com/reset?hidden now');
  assert.ok(!redactText('WIFI:T:WPA;S:Cafe;P:se\\;cret;;').includes('cret'));
  assert.equal(redactText('No link here. Really? Yes.'), 'No link here. Really? Yes.');
  assert.equal(redactText('https://a.com/page'), 'https://a.com/page');
});
await t('page text cannot hide control characters', () => assert.equal(inspectHead('<title>Pay\u202ePal &#8238;x</title>', 'https://a.com').title, 'Pay Pal x'));

/* -------------------------------------------------------------- Sentry */
const official = { organisation: 'GTBank', url: 'https://gtbank.com/', domain: 'gtbank.com', page: null, otherPages: [], pageNote: 'note', otherWebsites: [], evidence: ['e'], source: 'known_organisation' as const, verifiedAt: null, reason: 'r' };
await t('Sentry card carries the real destination', () => {
  const r = risky('https://gtbank-login.top/');
  r.destination = buildDestination(r, { official });
  const c = linkCard('x', r);
  assert.equal(c.leadsTo, 'gtbank-login.top');
  assert.equal(c.official?.url, 'https://gtbank.com/');
});
await t('Sentry cannot write addresses no check returned', () => {
  const out = groundLinks('Go to https://gtbank-secure.top/login or https://www.gtbank.com/made-up or https://ok.com/a.', 'user sent https://ok.com/a');
  assert.ok(!out.includes('gtbank-secure') && !out.includes('made-up'));
  assert.ok(out.includes('www.gtbank.com') && out.includes('https://ok.com/a.'));
});
await t('follow-up question re-checks the earlier link', async () => {
  const asked: string[] = [];
  const r = risky('https://gtbank-login.top/');
  r.destination = buildDestination(r, { official });
  const out = await sentryTurn({
    message: 'Can you find the official website instead?', history: [{ role: 'user', content: 'is https://gtbank-login.top/ safe' }, { role: 'assistant', content: 'no' }],
    tools: { checkLink: async (x) => (asked.push(x), r), checkIdentity: async () => { throw new Error('unused'); } },
  });
  assert.deepEqual(asked, ['https://gtbank-login.top/']);
  assert.ok(out.reply.includes('https://gtbank.com/'));
});
await t('no check, no claimed destination', async () => {
  const out = await sentryTurn({ message: 'Where does this link go?', history: [], tools: { checkLink: async () => { throw new Error('unused'); }, checkIdentity: async () => { throw new Error('unused'); } } });
  assert.equal(out.toolResults.length, 0);
});
console.log(`${passed} passed`);
