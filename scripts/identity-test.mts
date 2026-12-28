/**
 * Deterministic tests for lookalike / brand-impersonation detection (no network).
 *   npm run test:identity
 */
import assert from 'node:assert/strict';
import { domainToASCII } from 'node:url';
import { editDistance, findLookalike, KNOWN_BRANDS, skeleton, splitHost } from '../src/server/identity/lookalike.ts';
import { matchBrandByName, parseEmail, parseWebsite } from '../src/server/identity/checker.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}`);
    throw e;
  }
}
const kind = (h: string) => findLookalike(h)?.kind ?? null;

console.log('helpers');
test('skeleton folds Cyrillic and digits', () => assert.equal(skeleton('gtbаnk'), skeleton('gtbank')));
test('skeleton folds rn → m', () => assert.equal(skeleton('rnoniepoint'), skeleton('moniepoint')));
test('edit distance transposition = 1', () => assert.equal(editDistance('paystakc', 'paystack'), 1));
test('splitHost handles gov.ng', () => assert.deepEqual(splitHost('portal.jamb.gov.ng'), { sub: ['portal'], label: 'jamb', suffix: 'gov.ng', registrable: 'jamb.gov.ng' }));
test('splitHost handles com', () => assert.equal(splitHost('a.b.paypal.com').registrable, 'paypal.com'));

console.log('official domains are never flagged');
for (const h of ['gtbank.com', 'ibank.gtbank.com', 'www.paypal.com', 'portal.jamb.gov.ng', 'opayweb.com', 'kuda.com', 'sterling.ng', 'accounts.google.com', 'unilorin.edu.ng']) {
  test(h, () => assert.equal(findLookalike(h), null));
}

console.log('unrelated domains are not flagged');
for (const h of ['example.com', 'nairaland.com', 'jumia.com.ng', 'immigration.gov.uk', 'amazon.de', 'github.com', 'bbc.co.uk', 'medium.com', 'cbn.com', 'apple.ng']) {
  test(h, () => assert.equal(findLookalike(h), null));
}

console.log('imitations are caught');
test('Cyrillic а in gtbank', () => assert.equal(kind('gtbаnk.com'), 'homoglyph'));
test('punycode form is decoded', () => assert.equal(findLookalike(domainToASCII('gtbаnk.com'))?.brand, 'GTBank'));
test('digit swap paypa1', () => assert.equal(kind('paypa1.com'), 'homoglyph'));
test('rn for m in moniepoint', () => assert.equal(kind('rnoniepoint.com'), 'homoglyph'));
test('typo flutterwave', () => assert.equal(kind('flutterwve.com'), 'typosquat'));
test('transposed paystack', () => assert.equal(kind('paystakc.com'), 'typosquat'));
test('combosquat gtbank-verify', () => assert.equal(kind('gtbank-verify.com'), 'combosquat'));
test('combosquat opaybonus', () => assert.equal(kind('opaybonus.xyz'), 'combosquat'));
test('brand in subdomain', () => assert.equal(kind('gtbank.com.secure-check.xyz'), 'brand_in_subdomain'));
test('paypal subdomain of other domain', () => assert.equal(kind('paypal.login-help.top'), 'brand_in_subdomain'));
test('wrong suffix jamb.ng', () => assert.equal(kind('jamb.ng'), 'wrong_suffix'));
test('wrong suffix strength is medium', () => assert.equal(findLookalike('opayweb.net')?.strength, 'medium'));
test('high beats medium', () => assert.equal(findLookalike('paypal-verify.paypa1.com')?.strength, 'high'));
test('extra (verified org) brands', () =>
  assert.equal(findLookalike('kobokash-login.com', [{ name: 'Kobokash', tokens: ['kobokash'], domains: ['kobokash.example'], category: 'fintech' }])?.brand, 'Kobokash'));

console.log('identity checker parsing');
test('email with display name', () => assert.deepEqual(parseEmail('GTBank Care <care@gtbank-ng.com>'), { address: 'care@gtbank-ng.com', domain: 'gtbank-ng.com', displayName: 'GTBank Care' }));
test('bare email', () => assert.equal(parseEmail('a.b@Example.COM')?.domain, 'example.com'));
test('not an email', () => assert.equal(parseEmail('hello there'), null));
test('website with path and www', () => assert.equal(parseWebsite('https://www.paypal.com/signin?x=1'), 'paypal.com'));
test('bare word is not a website', () => assert.equal(parseWebsite('paypal'), null));
test('brand by full name', () => assert.equal(matchBrandByName('Access Bank PLC', KNOWN_BRANDS)?.name, 'Access Bank'));
test('brand by token', () => assert.equal(matchBrandByName('GTBank Customer Care', KNOWN_BRANDS)?.name, 'GTBank'));
test('unknown name', () => assert.equal(matchBrandByName('Mama Put Kitchen', KNOWN_BRANDS), null));

console.log('other countries');
for (const [h, brand] of [['hsbc-verify.com', 'HSBC'], ['barclays-login.co.uk', 'Barclays'], ['chase-secure.com', 'Chase'], ['royalmail-fee.com', 'Royal Mail'], ['usps-delivery.top', 'USPS'], ['irs-refund.com', 'IRS'], ['hmrc-refund.co.uk', 'HM Revenue & Customs'], ['safaricom-win.co.ke', 'Safaricom'], ['sbi-kyc.in', 'State Bank of India'], ['chase.com.login.top', 'Chase'], ['first-bank.ng', 'First Bank']] as const)
  test(`${h} imitates ${brand}`, () => assert.equal(findLookalike(h)?.brand, brand));
for (const h of ['unionbank.com', 'first-bank.com', 'fidelitybank.com', 'airtel.in', 'airtel.co.ke', 'immigration-services.com', 'revolt.com', 'wisecare.com', 'chase.org', 'ups.fr', 'hsbc.fr', 'sparkasse-koelnbonn.de', 'icici.bank.in', 'me.github.io', 'tax.service.gov.uk'])
  test(`${h} is not flagged`, () => assert.equal(findLookalike(h), null));
for (const [h, want] of [['a.x.gob.mx', 'x.gob.mx'], ['x.gouv.fr', 'x.gouv.fr'], ['x.nhs.uk', 'x.nhs.uk'], ['me.github.io', 'me.github.io'], ['www.x.com.br', 'x.com.br']] as const)
  test(`${h} belongs to ${want}`, () => assert.equal(splitHost(h).registrable, want));
test('people and other businesses are not mistaken for brands', () => {
  for (const n of ['Chase Miller', 'Kabsa Grill', 'Otherwise Studio', 'Wise Owl Books']) assert.equal(matchBrandByName(n, KNOWN_BRANDS), null, n);
  for (const [n, b] of [['Chase', 'Chase'], ['Absa Customer Care', 'Absa'], ['Royal Mail Delivery', 'Royal Mail'], ['HSBC UK', 'HSBC']]) assert.equal(matchBrandByName(n, KNOWN_BRANDS)?.name, b, n);
});

console.log(`\n${passed} passed`);
