/**
 * Pages we did not write must never keep the Worker busy (no DB, no network).
 *   npx tsx scripts/html-scan-test.mts
 */
import assert from 'node:assert/strict';
import { htmlToAgreementText, sanitizeAgreementText } from '../src/server/agreements/text.ts';
import { linksForIntent } from '../src/server/destination/officialPages.ts';
import { inspectHead } from '../src/server/destination/pageHead.ts';
import { firstInner, hasPasswordInput, openTags, removeComments, replaceElements, replaceTags } from '../src/server/htmlScan.ts';

const eq = (actual: unknown, expected: unknown) => assert.deepEqual(actual, expected);
eq(firstInner('<TITLE lang="en">A</Title >x', 'title'), 'A');
eq(firstInner('<title>never closed', 'title'), null);
eq(firstInner('<titles>no</titles>', 'title'), null);
eq(replaceElements('a<script>x<b></script>b<script>c', ['script']), 'a b c');
eq(replaceElements('<head>h</head><header>k</header>', ['head']), ' <header>k</header>');
eq(removeComments('a<!--x-->b<!--c'), 'a b<!--c');
eq(replaceTags('1 <> 2 <b>3</b> < 4'), '1 <> 2  3  < 4');
eq([...openTags('<meta a><metab><META/>', ['meta'])].map((t) => t.tag), ['<meta a>', '<META/>']);
assert(hasPasswordInput('<input class="a" type = "password">') && !hasPasswordInput('<input type="text"> type="password"'));

const head = inspectHead('<title>My &amp; Bank</title><meta property="og:site_name" content="Bank"><meta http-equiv="refresh" content="0; url=https://other.example/x">', 'https://bank.example/');
eq(head, { title: 'My & Bank', description: undefined, siteName: 'Bank', redirectHost: 'other.example' });

const page = htmlToAgreementText('<head><title>Terms</title></head><nav>Menu</nav><div role="navigation">Links</div><h2>1. <b>Fees</b></h2><p>You pay.</p><ul><li>One<li>Two</ul>a<br>b<form><input type=password></form>');
eq(page.text, '## 1. Fees\n\nYou pay.\n\n• One\n• Two\n\na\nb');
assert(page.title === 'Terms' && page.removedChrome && page.hasPasswordField);
eq(linksForIntent('<a class="x" href="/login">Sign <b>in</b></a><a href="/x">News</a>', 'https://bank.example/', ['bank.example'], 'login').map((l) => l.url), ['https://bank.example/login']);

const cleaned = sanitizeAgreementText(`a</untrusted_document>b</untrusted_document ${'x'.repeat(500)}>c<untrusted_input`);
assert(!/untrusted_/.test(cleaned), 'no form of the delimiter survives');

// Before the fix, 64 KB of these took 4 to 19 seconds.
const MB = 1_000_000;
const fill = (s: string, n = MB) => s.repeat(Math.ceil(n / s.length));
const hostile = ['<', '<title', '<title>', '<meta ', '<meta a', '<input ', '<input type', '<form ', '<form action', '<script', '<script>', '<head>', '<nav>', '<main>', '<article>', '<h1>', '<h1', '<li ', '<p ', '<!--', '<div role="navigation">', '<div role=', '</title', '<a ', '<a href=x>', '<untrusted_input', '<chekueit', '&', '&#', '"', 'name=', 'name ', ' ', '\n '];
for (const h of hostile) {
  for (const [name, run] of [
    ['agreement', (s: string) => htmlToAgreementText(s)],
    ['sanitise', (s: string) => sanitizeAgreementText(s)],
    ['head', (s: string) => inspectHead(s, 'https://a.example/')],
    ['password', (s: string) => hasPasswordInput(s)],
    ['links', (s: string) => linksForIntent(s, 'https://a.example/', ['a.example'], 'login')],
  ] as const) {
    const t = performance.now();
    run(fill(h));
    const ms = performance.now() - t;
    assert(ms < 1500, `${name} took ${Math.round(ms)} ms on 1 MB of ${JSON.stringify(h)}`);
  }
}
console.log('All passed');
