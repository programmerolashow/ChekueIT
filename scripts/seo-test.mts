/** Search metadata: one site address everywhere, and a sitemap that lists real pages. Run: npm run test:seo */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { linkOrigin, PUBLIC_PATHS, SITE_URL } from '../src/shared/site.ts';

const read = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('index.html');
const sitemap = read('public/sitemap.xml');
const robots = read('public/robots.txt');
const portal = read('src/portal/PortalApp.tsx');
const docs = read('src/portal/docs.tsx');

assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), PUBLIC_PATHS.map((p) => SITE_URL + p), 'sitemap.xml lists PUBLIC_PATHS');
assert.ok(robots.includes(`Sitemap: ${SITE_URL}/sitemap.xml`), 'robots.txt names the sitemap');
assert.ok(/^Disallow: \/api\/$/m.test(robots), 'the API is not crawled');
// ...except what public pages need: without it Google sees an error instead of the page.
const allowed = [...robots.matchAll(/^Allow: (\S+)$/gm)].map((m) => m[1]!);
for (const f of ['src/lib/auth.ts', 'src/lib/publicPlans.tsx', 'src/portal/IssuerPages.tsx', 'src/portal/StatusPage.tsx', 'src/portal/SupportPage.tsx'])
  for (const [, api] of read(f).matchAll(/fetch\(\s*['"`](\/api\/[\w-]+)(?!\/feedback|[\w/-]*feedback)/g)) assert.ok(allowed.includes(api!), `robots.txt lets search engines load ${api} (${f})`);
assert.ok(read('wrangler.jsonc').includes('"/google615ea8b499d49892.html"') && read('src/worker/index.ts').includes("'/google615ea8b499d49892.html'"), 'Search Console file stays in place');
assert.ok(html.includes('name="google-site-verification"'), 'Search Console verification stays in place');

assert.ok(!/workers\.dev/.test(html + sitemap + robots), 'no page names the old workers.dev address');
assert.ok(html.includes(`property="og:image" content="${SITE_URL}/`), 'the share image uses the site address');
for (const [, url] of html.matchAll(/"(https:\/\/[^"]*chekueit[^"]*)"/g)) assert.ok(url!.startsWith(`${SITE_URL}/`), `index.html uses the site address: ${url}`);
const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/.exec(html)![1]!);
assert.equal(ld['@graph'].length, 3);
assert.ok(!/aggregateRating|review/i.test(JSON.stringify(ld)), 'no invented ratings');
assert.ok(fs.existsSync(new URL('../public/icons/icon-512.png', import.meta.url)));
const description = /name="description"\s+content="([^"]+)"/.exec(html)![1]!;
assert.ok(description.length > 60 && description.length < 200 && !/nigeria/i.test(description), 'the description fits a search result and names no single country');

// Looking an icon up by a text keeps the whole library (1.7 MB, compressed) in the first download.
assert.ok(!/\b(Bold|Outline)\[/.test(read('src/components/ui/icons.tsx')), 'icons are named in the code');

// Links that leave the app always use the official address, wherever they were made.
assert.equal(linkOrigin('https://chekueit.olanrewajuillias.workers.dev/api/x?y=1'), SITE_URL);
assert.equal(linkOrigin(SITE_URL), SITE_URL);
assert.equal(linkOrigin('http://localhost:3000/a'), 'http://localhost:3000');
assert.equal(linkOrigin('https://localhost.example.com'), SITE_URL);
for (const f of ['components/organization/QrPage.tsx', 'components/ReportDetailView.tsx', 'components/IntegrationsView.tsx', 'landing/Landing.tsx', 'portal/ApiReference.tsx', 'portal/docs.tsx'])
  assert.ok(!/(?<!linkOrigin\()window\.location\.origin/.test(read(`src/${f}`)), `${f} makes links with linkOrigin()`);

// Every public address is a page the app really has.
for (const p of PUBLIC_PATHS.slice(1)) {
  const slug = p.startsWith('/developers/docs/') ? p.slice('/developers/docs/'.length) : null;
  if (slug) assert.ok(new RegExp(`^  '?${slug}'?: \\{`, 'm').test(docs), `docs page ${slug}`);
  else assert.ok(p === '/developers' || portal.includes(`'${p}': {`), `portal page ${p}`);
}
assert.match(read('src/main.tsx'), /hideFromSearch\(\);\s+root\.render\(<LanguageRoot page=\{\(\) => <Suspense fallback=\{null\}><App /, 'the signed-in app and shared reports stay out of search engines');
assert.match(read('src/worker/index.ts'), /'X-Robots-Tag', 'noindex'/, 'API replies are not search results');
console.log('seo: all passed');
