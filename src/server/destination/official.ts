/**
 * Official destination lookup (part of ChekueIT Destination Intelligence).
 *
 * The only place a website can be called official. Two sources, in order:
 *   1. organisations a ChekueIT administrator verified (database);
 *   2. the reviewed list of well-known organisations (KNOWN_BRANDS).
 * AI output and search results are never inputs. The checked page's title can
 * say who it claims to be, but the address always comes from the two sources.
 * When more than one organisation could be meant, nothing is suggested.
 */
import type { Destination, OfficialDestination } from '../../shared/destination.ts';
import { KNOWN_BRANDS, splitHost, type KnownBrand, type LookalikeMatch } from '../identity/lookalike.ts';
import { validateUrlForSsrf } from '../ssrf.ts';
import { detectIntent, fetchOfficialPage, INTENT_LABEL, linksForIntent, type PageFetcher, type PageIntent, type PageLink } from './officialPages.ts';

const owns = (b: KnownBrand, host: string) => b.domains.some((d) => host === d || host.endsWith(`.${d}`));
const sourceOf = (b: KnownBrand) => (b.verified ? 'verified_organisation' : 'known_organisation') as OfficialDestination['source'];

export function ownerOf(host: string, verified: KnownBrand[]): Destination['belongsTo'] {
  const h = host.toLowerCase();
  const b = [...verified, ...KNOWN_BRANDS].find((x) => owns(x, h));
  return b ? { organisation: b.name, source: sourceOf(b) } : null;
}

/** An organisation's own web address written into the path of someone else's website ("evil.top/gtbank.com/login"). */
export function brandInPath(url: string, verified: KnownBrand[]): KnownBrand | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const brands = [...verified, ...KNOWN_BRANDS];
  const host = u.hostname.toLowerCase();
  if (brands.some((b) => owns(b, host))) return null;
  const segments = u.pathname.toLowerCase().split('/').map((s) => s.replace(/^www\./, ''));
  return brands.find((b) => b.domains.some((d) => segments.includes(d))) ?? null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface OfficialQuery {
  destinationHost: string;
  lookalike?: Pick<LookalikeMatch, 'brand'> | null;
  pathBrand?: KnownBrand | null;
  /** Typed by the user. */
  expectedDomain?: string;
  intendedPurpose?: string;
  /** What the checked page calls itself. Only used to recognise who it claims to be. */
  pageTitle?: string;
  checkedUrl: string;
  hasPasswordField?: boolean;
}

/** Which organisation the link imitates, or the user said they expected. Null when unclear. */
export function matchOrganisation(q: OfficialQuery, verified: KnownBrand[]): { brand: KnownBrand; reason: string } | null {
  const brands = [...verified, ...KNOWN_BRANDS];
  const host = q.destinationHost.toLowerCase();
  const pick = (found: KnownBrand[], reason: (b: KnownBrand) => string) => {
    // The same organisation can be both verified and on the built-in list.
    const distinct = found.filter((b, i) => found.findIndex((x) => x.domains.some((d) => b.domains.includes(d))) === i);
    return distinct.length === 1 && !owns(distinct[0], host) ? { brand: distinct[0], reason: reason(distinct[0]) } : null;
  };
  if (q.lookalike) {
    const name = q.lookalike.brand;
    return pick(brands.filter((b) => b.name === name), (b) => `The link looks like ${b.name}, but it is not on ${b.name}'s own website.`);
  }
  if (q.pathBrand) return pick([q.pathBrand], (b) => `The link contains ${b.name}'s web address, but it belongs to a different website.`);
  const expected = q.expectedDomain?.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  if (expected) {
    const found = brands.filter((b) => owns(b, expected));
    if (found.length) return pick(found, (b) => `You said you expected ${b.name}'s website.`);
  }
  const named = (text: string) => brands.filter((b) => b.name.length >= 3 && new RegExp(`(^|[^\\p{L}\\p{N}])${escape(b.name)}($|[^\\p{L}\\p{N}])`, 'iu').test(text));
  const inPurpose = named(q.intendedPurpose ?? '');
  if (inPurpose.length) return pick(inPurpose, (b) => `You said the link is for ${b.name}.`);
  // "Wise" or "Chase" in a title is usually just the word.
  const inTitle = named(q.pageTitle ?? '').filter((b) => !b.generic || b.category !== 'global');
  if (inTitle.length) return pick(inTitle, (b) => `The page mentions ${b.name}, but it is not on ${b.name}'s own website.`);
  return null;
}

type Resolves = (url: string) => Promise<boolean>;
const resolvesPublicly: Resolves = async (url) => (await validateUrlForSsrf(url)).safe;

interface Site {
  home: string;
  /** Where the homepage was actually read, for relative links. */
  readAt: string;
  state: 'ok' | 'unavailable';
  html: string;
  others: string[];
}
const TTL_MS = 30 * 60 * 1000;
/** Per isolate. Successful answers only, so an outage is not remembered. */
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, run: () => Promise<T>, keep: (v: T) => boolean): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  const value = await run();
  if (keep(value)) {
    if (cache.size > 200) cache.clear();
    cache.set(key, { at: Date.now(), value });
  }
  return value;
}

async function openSite(b: KnownBrand, resolves: Resolves, fetchPage: PageFetcher, signal: AbortSignal): Promise<Site | null> {
  // Some organisations only publish the www address.
  const domain = b.domains[0];
  const hosts = splitHost(domain).sub.length ? [domain] : [domain, `www.${domain}`];
  const live = await Promise.all(hosts.map((h) => resolves(`https://${h}/`).catch(() => false)));
  const homes = hosts.filter((_, i) => live[i]).map((h) => `https://${h}/`);
  if (!homes.length) return null;
  const pages = await Promise.all(homes.map((h) => fetchPage(h, b.domains, signal)));
  const ok = pages.find((p) => p.state === 'ok');
  // The listed domain now sends people somewhere we cannot vouch for.
  if (!ok && pages.some((p) => p.state === 'left_domain')) return null;
  const others = (await Promise.all(b.domains.slice(1, 4).map(async (d) => ((await resolves(`https://${d}/`).catch(() => false)) ? `https://${d}/` : null)))).filter((x): x is string => !!x);
  const secure = ok?.url.startsWith('https:') ? ok : undefined;
  return { home: secure ? new URL('/', secure.url).href : homes[0], readAt: secure?.url ?? homes[0], state: ok ? 'ok' : 'unavailable', html: ok?.html ?? '', others };
}

async function exactPages(site: Site, b: KnownBrand, intent: PageIntent, fetchPage: PageFetcher, signal: AbortSignal): Promise<PageLink[]> {
  const candidates = linksForIntent(site.html, site.readAt, b.domains, intent).slice(0, 3);
  const pages = await Promise.all(candidates.map((u) => fetchPage(u.url, b.domains, signal)));
  return candidates.filter((_, i) => pages[i].state === 'ok' && pages[i].url.startsWith('https:') && pages[i].url !== site.home && pages[i].url !== site.readAt);
}

/** Whole search budget: a slow official site must not hold up the warning. */
const BUDGET_MS = 8000;

/**
 * Suggested only while the official domain answers in public DNS and stays on
 * the organisation's own domains, so a lapsed or hijacked one is not offered.
 */
export async function findOfficialDestination(
  q: OfficialQuery,
  verified: KnownBrand[],
  deps: { resolves?: Resolves; fetchPage?: PageFetcher; useCache?: boolean } = {},
): Promise<OfficialDestination | null> {
  const m = matchOrganisation(q, verified);
  if (!m?.brand.domains.length) return null;
  const { brand } = m;
  const resolves = deps.resolves ?? resolvesPublicly;
  const fetchPage = deps.fetchPage ?? fetchOfficialPage;
  const remember = <T>(key: string, run: () => Promise<T>, keep: (v: T) => boolean) => (deps.useCache === false ? run() : cached<T>(key, run, keep));
  const signal = AbortSignal.timeout(BUDGET_MS);
  const key = brand.domains.join(',');
  const site = await remember(`site:${key}`, () => openSite(brand, resolves, fetchPage, signal), (v) => v?.state === 'ok');
  if (!site) return null;

  const intent = detectIntent({ purpose: q.intendedPurpose, url: q.checkedUrl, pageTitle: q.pageTitle, hasPasswordField: q.hasPasswordField });
  const pages = intent && site.state === 'ok' ? await remember<PageLink[]>(`page:${key}:${intent}`, () => exactPages(site, brand, intent, fetchPage, signal), (v) => v.length > 0) : [];
  const [exact, ...otherPages] = pages;
  const label = intent ? INTENT_LABEL[intent] : '';
  return {
    organisation: brand.name,
    url: site.home,
    domain: brand.domains[0],
    page: exact ? { ...exact, label } : null,
    otherPages,
    pageNote: intent && !exact ? `ChekueIT could not verify the exact ${label}, so this is ${brand.name}'s main website. Find the ${label} from there.` : null,
    otherWebsites: site.others,
    evidence: [
      brand.verified ? `A ChekueIT administrator verified ${brand.name} and its web address.` : `${brand.domains[0]} is on ChekueIT's list of official websites of well-known organisations.`,
      site.state === 'ok' ? 'The website answered just now, or within the last 30 minutes, and stayed on its own domain.' : 'The address is live, but the website did not let ChekueIT open it, so its pages were not checked.',
      ...(exact ? [`${brand.name}'s own homepage links to this page with the words "${exact.linkText}".`] : []),
    ],
    source: sourceOf(brand),
    verifiedAt: brand.verifiedAt ?? null,
    reason: m.reason,
  };
}
