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
await t('user code canonicalisation', () => {
  assert.equal(canonicalUserCode('abcd efgh'), 'ABCD-EFGH');
  assert.equal(canonicalUserCode('ABCD-EFG0'), null, '0 is not in the alphabet');
  assert.equal(canonicalUserCode('ABC'), null);
});
console.log(`${passed} passed`);
