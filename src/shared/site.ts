/**
 * The public address of ChekueIT. If the site moves again, change
 * it here, then in index.html, public/robots.txt and public/sitemap.xml
 * (npm run test:seo fails until all four agree).
 */
export const SITE_URL = 'https://chekueit.digital';

/**
 * Where links that leave the app must point: certificate QR codes, shared
 * reports, emails, API examples. Always the official address, even for someone
 * using another address of the site, because a printed code cannot be changed
 * later. Local development keeps its own address.
 */
export function linkOrigin(current: string): string {
  const { hostname, origin } = new URL(current);
  return hostname === 'localhost' || hostname === '127.0.0.1' ? origin : SITE_URL;
}

/** Public pages that search engines should list. public/sitemap.xml holds the same ones. */
export const PUBLIC_PATHS = [
  '/',
  '/business',
  '/issuers',
  '/developers',
  '/developers/pricing',
  '/developers/support',
  ...['quickstart', 'authentication', 'environments', 'api-reference', 'webhooks', 'async-and-idempotency', 'errors', 'troubleshooting', 'rate-limits', 'security', 'sdks', 'guides', 'versioning', 'changelog'].map((s) => `/developers/docs/${s}`),
  '/status',
  '/terms',
  '/refund-policy',
  '/privacy',
];
