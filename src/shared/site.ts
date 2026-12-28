/**
 * The public address of ChekueIT. When the site moves to its own domain, change
 * it here, then in index.html, public/robots.txt and public/sitemap.xml
 * (npm run test:seo fails until all four agree).
 */
export const SITE_URL = 'https://chekueit.olanrewajuillias.workers.dev';

/** Public pages that search engines should list. public/sitemap.xml holds the same ones. */
export const PUBLIC_PATHS = [
  '/',
  '/issuers',
  '/developers',
  '/developers/pricing',
  '/developers/support',
  ...['quickstart', 'authentication', 'environments', 'api-reference', 'webhooks', 'async-and-idempotency', 'errors', 'rate-limits', 'security', 'sdks', 'guides', 'changelog'].map((s) => `/developers/docs/${s}`),
  '/status',
  '/terms',
  '/privacy',
];
