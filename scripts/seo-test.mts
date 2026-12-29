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
assert.ok(/Disallow: \/api\//.test(robots) && robots.includes('Allow: /api/public-plans'), 'the API is not crawled, except the prices');

assert.ok(!/workers\.dev/.test(html + sitemap + robots), 'no page names the old workers.dev address');
assert.ok(html.includes(`property="og:image" content="${SITE_URL}/`), 'the share image uses the site address');
for (const [, url] of html.matchAll(/"(https:\/\/[^"]*chekueit[^"]*)"/g)) assert.ok(url!.startsWith(`${SITE_URL}/`), `index.html uses the site address: ${url}`);
const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/.exec(html)![1]!);
assert.equal(ld['@graph'].length, 3);
assert.ok(!/aggregateRating|review/i.test(JSON.stringify(ld)), 'no invented ratings');
assert.ok(fs.existsSync(new URL('../public/icons/icon-512.png', import.meta.url)));
const description = /name="description"\s+content="([^"]+)"/.exec(html)![1]!;
assert.ok(description.length > 60 && description.length < 200 && !/nigeria/i.test(description), 'the description fits a search result and names no single country');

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
assert.ok(read('src/main.tsx').includes('if (isShareLink) hideFromSearch();'), 'shared reports stay out of search engines');
console.log('seo: all passed');
