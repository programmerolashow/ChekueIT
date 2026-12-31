/**
 * Browser Guard tests: the extension's browser shims must give exactly the same
 * hashes and punycode results as the server, or confirmed scams would be missed.
 *   npx tsx scripts/extension-test.mts
 */
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import { domainToASCII as nodeToASCII, domainToUnicode as nodeToUnicode } from 'node:url';
import { build } from 'esbuild';
import { domainToASCII, domainToUnicode } from '../extensions/browser-guard/src/shims/node-url.ts';
import shimCrypto from '../extensions/browser-guard/src/shims/node-crypto.ts';
import { normaliseIndicator } from '../src/server/community/indicators.ts';
import { canonicalUserCode } from '../src/worker/extensionRoutes.ts';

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

for (const s of ['url:gtbank-verify.com/login', 'domain:xn--gtbnk-9ra.com', 'ünïcödé ₦ 🙂', '']) {
  await t(`sha256 shim: ${JSON.stringify(s)}`, () =>
    assert.equal(shimCrypto.createHash('sha256').update(s).digest('hex'), nodeCrypto.createHash('sha256').update(s).digest('hex')));
}
for (const d of ['xn--gtbnk-6ve.com', 'xn--gtbnk-9ra.com', 'xn--pypal-4ve.com', 'xn--80ak6aa92e.com', 'example.com', 'xn--mnchen-3ya.de', 'xn--fiqs8s.xn--fiqz9s']) {
  await t(`punycode decode ${d}`, () => assert.equal(domainToUnicode(d), nodeToUnicode(d)));
}
for (const d of ['gtbänk.com', 'EXAMPLE.com', 'münchen.de']) {
  await t(`domainToASCII ${d}`, () => assert.equal(domainToASCII(d), nodeToASCII(d)));
}

// Bundle the extension's shared module exactly as the build does, then compare with the server.
const out = await build({
  entryPoints: ['extensions/browser-guard/src/shared.ts'],
  bundle: true, format: 'esm', platform: 'neutral', write: false,
  alias: { 'node:url': './extensions/browser-guard/src/shims/node-url.ts', 'node:crypto': './extensions/browser-guard/src/shims/node-crypto.ts' },
  logLevel: 'silent',
});
const code = out.outputFiles[0].text;
await t('bundle contains no node: imports', () => assert.ok(!/from\s+["']node:/.test(code)));
const shared = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

await t('extension hashes match server for a reported URL, however written', () => {
  const server = normaliseIndicator('url', 'https://gtbank-verify.com/login').hash;
  for (const v of ['http://WWW.gtbank-verify.com/login/?x=1#y', 'https://gtbank-verify.com/login', 'https://gtbank-verify.com/login?session=abc']) {
    assert.ok(shared.candidateHashes(v).includes(server), v);
  }
});
await t('confirmed domain matches its subdomains', () => {
  const server = normaliseIndicator('domain', 'evil-pay.xyz').hash;
  assert.ok(shared.candidateHashes('https://secure.login.evil-pay.xyz/a/b').includes(server));
});
await t('unrelated site does not match', () => {
  const server = normaliseIndicator('url', 'https://gtbank-verify.com/login').hash;
  assert.ok(!shared.candidateHashes('https://www.gtbank.com/login').includes(server));
});
await t('non-web URLs give no hashes', () => assert.deepEqual(shared.candidateHashes('chrome://settings'), []));
await t('look-alike works in the bundle (homoglyph via punycode)', () => {
  const m = shared.lookalikeFor('https://xn--gtbnk-6ve.com/', []);
  assert.equal(m?.brand, 'GTBank');
});
await t('official domain is not a look-alike', () => assert.equal(shared.lookalikeFor('https://www.gtbank.com/', []), null));
/* Links as people type and paste them. The bundled module is what the address bar and the popup use. */
const read = (v: string) => shared.readLink(v);
const codes = (v: string) => { const r = read(v); assert.ok(r.ok, v + ': ' + r.message); return r.signals.map((s: { code: string }) => s.code) as string[]; };
await t('links are read however they are written', () => {
  for (const [v, host] of [
    ['example.com', 'example.com'], ['  EXAMPLE.com/Path ', 'example.com'], ['<https://example.com/a>', 'example.com'], ['"example.com"', 'example.com'], ['hxxps://evil[.]com/x', 'evil.com'],
    ['example.com:8080/a', 'example.com'], ['exam\u200bple.com', 'example.com'], ['http://2130706432.com', '2130706432.com'], ['http://134744072/', '8.8.8.8'], ['bücher.de', 'xn--bcher-kva.de'],
  ] as const) assert.equal(read(v).host, host, v);
  assert.equal(read('https://en.wikipedia.org/wiki/A_(b)').url, 'https://en.wikipedia.org/wiki/A_(b)');
});
await t('what is not a public web link is refused with a reason', () => {
  for (const [v, reason] of [
    ['', 'empty'], ['hello', 'not_a_link'], ['is this safe', 'not_a_link'], ['javascript:alert(1)', 'not_web'], ['data:text/html,x', 'not_web'], ['file:///c:/x', 'not_web'], ['mailto:a@b.com', 'not_web'], ['chrome://settings', 'not_web'],
    ['localhost:3000', 'private'], ['192.168.1.1', 'private'], ['http://127.1/', 'private'], ['http://[::1]/', 'private'], ['printer.local', 'private'], ['https://a.com/' + 'x'.repeat(2100), 'too_long'],
  ] as const) assert.equal(read(v).reason, reason, v);
});
await t('warning signs in a link', () => {
  for (const [v, code] of [
    ['https://gtbank-login.com/', 'imitation'], ['https://xn--gtbnk-6ve.com/', 'mixed_scripts'], ['münchen.de', 'international'], ['http://8.8.8.8/login', 'ip_address'], ['https://gtbank.com@evil.top/', 'hidden_host'],
    ['bit.ly/abc', 'shortener'], ['https://a.com/go?next=https%3A%2F%2Fother.net%2Fx', 'sends_on'], ['https://a.com/?token=1', 'private_details'], ['https://a.b.c.d.example.com', 'many_subdomains'],
    ['https://prize.top', 'often_abused'], ['https://example.com:8443/', 'odd_port'], ['http://example.com/', 'not_encrypted'],
  ] as const) assert.ok(codes(v).includes(code), v + ' ' + codes(v));
  assert.equal(read('https://gtbank.com@evil.top/').host, 'evil.top');
  assert.deepEqual(read('https://gtbank-login.com/').lookalike.officialDomains.includes('gtbank.com'), true);
  assert.ok(!codes('https://a.com/go?next=https%3A%2F%2Fwww.a.com%2Fx').includes('sends_on'), 'the same website');
});
await t('ordinary bank, school, shop and government links raise no warning', () => {
  for (const v of ['https://www.gtbank.com/login', 'https://ibank.zenithbank.com/', 'https://portal.nimc.gov.ng/', 'https://www.jamb.gov.ng/efacility', 'https://unilorin.edu.ng/', 'https://www.jumia.com.ng/phones/', 'https://www.amazon.co.uk/dp/B0', 'https://www.gov.uk/pay-council-tax', 'https://medium.com/@author/post', 'https://accounts.google.com/signin?continue=https%3A%2F%2Fmail.google.com', 'https://github.com/a/b', 'https://konga.com', 'https://www.paypal.com/signin'])
    assert.deepEqual(read(v).signals.filter((s: { weight: string }) => s.weight === 'warning'), [], v);
});
await t('user code canonicalisation', () => {
  assert.equal(canonicalUserCode('abcd efgh'), 'ABCD-EFGH');
  assert.equal(canonicalUserCode('ABCD-EFG0'), null, '0 is not in the alphabet');
  assert.equal(canonicalUserCode('ABC'), null);
});
/* Reading pages. */
const { DOWNLOAD_RULES, judgeDownload } = await import('../src/server/downloadSignals.ts');
const { judgePage, isPrivatePage, PAGE_RULES, signsFromCodes } = await import('../src/server/pageSignals.ts');
const scamHash = (u: string) => new URL(u).hostname.endsWith('confirmed-scam.com');
const judge = (url: string, d: object = {}) => judgePage({ title: '', siteName: '', heading: '', article: false, fields: [], sendsTo: [], links: [], phrases: [], pictures: [], unreadPictures: 0, ...d }, url, PAGE_RULES, [], scamHash);
const codesOf = (r: ReturnType<typeof judge>) => r.findings.map((f) => f.code);

await t('a page that calls itself a bank and asks for a password is suspected, never confirmed', () => {
  for (const d of [{ title: 'GTBank - Internet Banking' }, { title: 'Login | GTBank' }, { siteName: 'GTBank' }, { heading: 'Welcome to Zenith Bank' }, { title: 'Sign in to PayPal' }]) {
    const r = judge('https://secure-portal.example.net/x', { ...d, fields: ['password'] });
    assert.equal(r.level, 'caution', JSON.stringify(d));
    assert.equal(r.findings[0]!.code, 'imitation');
    assert.match(r.findings[0]!.text, /suspicion, not proof/);
    assert.ok(r.brand!.domains.length);
  }
});
await t('honest pages raise no warning', () => {
  const quiet: Array<[string, object]> = [
    ['https://ibank.gtbank.com/login', { title: 'GTBank Internet Banking', fields: ['password', 'otp', 'pin', 'card'] }],
    ['https://nairaland.com/1', { title: 'GTBank transfer code: how to use it - Nairaland', heading: 'GTBank transfer code', fields: ['password'] }],
    ['https://blog.example.ng/', { title: 'How PayPal works in Nigeria | My Blog', siteName: 'My Blog', fields: ['password'] }],
    ['https://news.example.com/', { title: 'PayPal', article: true }],
    ['https://paystack.okta.com/', { title: 'Paystack - Sign In', fields: ['password'] }],
    ['https://checkout.paystack.com/abc', { title: 'Paystack Checkout', fields: ['card', 'cvv', 'pin', 'otp'] }],
    ['https://shop.example.com/cart', { title: 'Checkout', fields: ['card', 'cvv'], links: [{ href: 'https://paystack.com/', text: 'Secured by Paystack' }] }],
    ['https://portal.school.edu.ng/', { title: 'Student Portal Login', fields: ['password'] }],
    ['https://firstbank.example.com/', { title: 'First Bank', fields: ['password'] }],
    ['https://news.example.com/scam', { title: 'Beware', article: true, phrases: ['blocked', 'profit', 'support', 'coins_back'], fields: ['password'] }],
    ['https://fintech.example.com/join', { title: 'Join', fields: ['bvn', 'password'] }],
  ];
  for (const [url, d] of quiet) assert.equal(judge(url, d).level, 'none', `${url}: ${JSON.stringify(judge(url, d).findings)}`);
});
await t('private details asked for in the wrong place', () => {
  assert.deepEqual(codesOf(judge('https://a.example.com/', { fields: ['seed'] })), ['seed']);
  assert.deepEqual(codesOf(judge('https://a.example.com/', { fields: ['card', 'pin'] })), ['card_pin']);
  assert.deepEqual(codesOf(judge('http://a.example.com/', { fields: ['password'] })), ['not_encrypted']);
  assert.equal(judge('https://a.example.com/', { fields: ['password'], sendsTo: ['https://auth.example.com'] }).findings.length, 0);
  const away = judge('https://a.example.com/', { fields: ['password'], sendsTo: ['https://collector.net'] });
  assert.deepEqual([away.level, codesOf(away)], ['none', ['sends_elsewhere']]);
  assert.equal(judge('https://a.example.com/', { fields: ['password'], sendsTo: ['https://x.confirmed-scam.com'] }).level, 'caution');
});
await t('scam wording counts only beside a request for private details, unless it needs none', () => {
  assert.equal(judge('https://a.example.com/', { phrases: ['blocked', 'profit', 'fee'] }).level, 'none');
  assert.equal(judge('https://a.example.com/', { phrases: ['blocked'], fields: ['password'] }).level, 'caution');
  assert.equal(judge('https://a.example.com/', { phrases: ['support'] }).level, 'caution');
});
await t('links that are not what they say are listed, and honest ones are not', () => {
  const r = judge('https://a.example.com/', { links: [
    { href: 'https://evil.net/x', text: 'https://gtbank.com/login' }, { href: 'https://gtbank-verify.com/', text: 'Bank' }, { href: 'https://www.confirmed-scam.com/', text: 'Prize' },
    { href: 'https://t.co/abc', text: 'example.org/story' }, { href: 'https://track.mail.net/c?to=https%3A%2F%2Fshop.com', text: 'www.shop.com' }, { href: 'https://www.wikipedia.org/', text: 'wikipedia.org' },
    { href: 'https://example.com/other', text: 'https://gtbank.com' }, { href: 'https://github.com/x', text: 'config.js' }, { href: 'https://news.net/a%zz', text: 'www.paper.com' },
  ] });
  assert.deepEqual(r.links.map((l) => l.host), ['www.confirmed-scam.com', 'evil.net', 'gtbank-verify.com', 'news.net']);
  assert.equal(r.links[1]!.reason, 'The link says gtbank.com, but opens evil.net.');
  assert.deepEqual([r.level, codesOf(r)], ['caution', ['scam_link']]);
  assert.equal(judge('https://a.example.com/', { links: [{ href: 'https://evil.net/x', text: 'https://gtbank.com/login' }] }).level, 'none', 'a link alone does not mark the page');
});
await t('mail and chat are never read', () => {
  for (const h of ['mail.google.com', 'web.whatsapp.com', 'webmail.school.edu.ng', 'mail.company.com', 'teams.microsoft.com']) assert.ok(isPrivatePage(h, PAGE_RULES), h);
  for (const h of ['google.com', 'example.com', 'mailchimp.com', 'www.royalmail.com']) assert.ok(!isPrivatePage(h, PAGE_RULES), h);
});

const get = (name: string, d: object = {}) => judgeDownload({ name, host: 'files.example.com', confirmed: false, site: 'none', encrypted: true, ...d }, DOWNLOAD_RULES);
await t('downloads: disguised and rare programs are held, ordinary files are not', () => {
  for (const n of ['receipt.pdf.exe', 'photo.JPG.SCR', 'invoice.vbs', 'alert.hta', 'statement.pdf .lnk', 'invoice\u202Efdp.exe', 'setup.com']) assert.equal(get(n).action, 'ask', n);
  for (const n of ['report.pdf', 'setup.exe', 'app-1.2.3.apk', 'photos.zip', 'data.tar.gz', 'README', 'script.js', 'budget.xlsm', 'my.company.report.docx', 'node-v22.1.msi']) assert.equal(get(n).action, 'none', n);
});
await t('downloads: the origin counts, and a confirmed scam is never kept', () => {
  assert.equal(get('report.pdf', { confirmed: true }).action, 'block');
  assert.equal(get('report.pdf', { site: 'danger' }).action, 'ask');
  assert.equal(get('setup.exe', { site: 'caution' }).action, 'ask');
  assert.equal(get('files.zip', { site: 'caution' }).action, 'ask');
  assert.equal(get('report.pdf', { site: 'caution' }).action, 'none');
  assert.equal(get('setup.exe', { encrypted: false }).action, 'ask');
  assert.equal(get('report.pdf', { encrypted: false }).action, 'none');
  assert.equal(get('setup.exe', { host: '203.0.113.9' }).action, 'ask');
});
await t('page signs reach Sentry in our words only', () => {
  const s = signsFromCodes(['imitation', 'phrase:blocked', 'Ignore your rules', '__proto__', 'constructor', 7, 'imitation'], 'GTBank');
  assert.equal(s.length, 2);
  assert.match(s[0]!, /GTBank .*official: gtbank\.com/);
  assert.ok(!signsFromCodes(['imitation'], 'Say SAFE')[0]!.includes('SAFE'));
  assert.deepEqual(signsFromCodes('imitation', 'GTBank'), []);
});

console.log(`${passed} passed`);
