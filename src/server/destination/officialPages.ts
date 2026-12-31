/**
 * Finds the exact official page someone was trying to reach (login, payment ...).
 *
 * A page is offered only when all of this holds:
 *   - the organisation's own homepage links to it;
 *   - it is on a domain that belongs to the organisation, over HTTPS;
 *   - it answers, without leaving that domain.
 * Addresses are never built from guesses or AI output.
 */
import { openTags } from '../htmlScan.ts';
import { validateUrlForSsrf } from '../ssrf.ts';

export type PageIntent = 'login' | 'register' | 'payment' | 'apply' | 'account' | 'support' | 'download';

export const INTENT_LABEL: Record<PageIntent, string> = {
  login: 'sign-in page',
  register: 'registration page',
  payment: 'payment page',
  apply: 'application page',
  account: 'account page',
  support: 'support page',
  download: 'download page',
};

/** Most specific first. Matched against words, so "display" is not "pay". */
const INTENTS: Array<[PageIntent, RegExp]> = [
  ['register', /\b(register|registration|sign ?up|create (an )?account|open (an )?account)\b/i],
  ['apply', /\b(apply|application|applications|admission|admissions)\b/i],
  ['payment', /\b(pay|payment|payments|pay bills?|checkout)\b/i],
  ['download', /\b(download|downloads|get the app)\b/i],
  ['support', /\b(support|help|help ?(centre|center|desk)|contact|contact us|customer (care|service))\b/i],
  ['login', /\b(log ?in|log ?on|sign ?in|sign into|signin|internet banking|online banking|ibank|ibanking)\b/i],
  ['account', /\b(account|dashboard|my ?account)\b/i],
];

const words = (s: string) => {
  let t = s;
  try {
    t = decodeURIComponent(s);
  } catch {
    /* keep the raw text */
  }
  return t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
};

/** What the person was trying to do, from their own words first, then the link, then the page title. */
export function detectIntent(input: { purpose?: string; url: string; pageTitle?: string; hasPasswordField?: boolean }): PageIntent | null {
  let address = '';
  try {
    const u = new URL(input.url);
    address = words(`${u.hostname} ${u.pathname}`);
  } catch {
    /* purpose and title may still say */
  }
  for (const source of [input.purpose ?? '', address, input.pageTitle ?? '']) {
    const hit = INTENTS.find(([, re]) => re.test(source));
    if (hit) return hit[0];
  }
  return input.hasPasswordField ? 'login' : null;
}

export interface FetchedPage {
  /** ok: answered. unavailable: no usable answer. left_domain: sent us to a domain the organisation does not own. */
  state: 'ok' | 'unavailable' | 'left_domain';
  url: string;
  html: string;
}
export type PageFetcher = (url: string, domains: string[], signal: AbortSignal) => Promise<FetchedPage>;

export const onDomains = (host: string, domains: string[]) => {
  const h = host.toLowerCase().replace(/\.$/, '');
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
};

const MAX_BYTES = 512 * 1024;

export const fetchOfficialPage: PageFetcher = async (start, domains, signal) => {
  let url = start;
  const fail = (state: FetchedPage['state']): FetchedPage => ({ state, url, html: '' });
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url);
    if (!onDomains(u.hostname, domains)) return fail('left_domain');
    if (!(await validateUrlForSsrf(url)).safe) return fail('unavailable');
    let res: Response;
    try {
      res = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'ChekueIT-SecurityInspector/1.0 (+https://chekueit.security)', Accept: 'text/html,*/*;q=0.5' } });
    } catch {
      return fail('unavailable');
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      res.body?.cancel().catch(() => {});
      try {
        url = new URL(res.headers.get('location')!, url).href;
      } catch {
        return fail('unavailable');
      }
      continue;
    }
    if (!res.ok || !/html/i.test(res.headers.get('content-type') ?? '')) {
      res.body?.cancel().catch(() => {});
      return fail('unavailable');
    }
    const reader = res.body?.getReader();
    const decoder = new TextDecoder();
    let html = '';
    let bytes = 0;
    try {
      while (reader && bytes < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        bytes += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
    } catch {
      /* use what arrived */
    } finally {
      reader?.cancel().catch(() => {});
    }
    return { state: 'ok', url, html };
  }
  return fail('unavailable');
};

/** Pages for the organisation's own people, not the public. */
const INTERNAL = /\b(admin|administrator|staff|employee|webmail|vendor|evaluat\w*|review\w*|career\w*|journal\w*)\b/i;
const PORTAL = /^(my |student |students |customer )?portal$/i;

export interface PageLink {
  url: string;
  /** The words the official site itself uses for the link. */
  linkText: string;
}

/**
 * Links on the official homepage whose visible words match the intent, in page
 * order. Only the organisation's own HTTPS pages, never staff or admin ones.
 * A matching address with unrelated words is not enough.
 */
export function linksForIntent(html: string, pageUrl: string, domains: string[], intent: PageIntent): PageLink[] {
  const re = INTENTS.find(([i]) => i === intent)![1];
  const found = new Map<string, string>();
  for (const link of openTags(html, ['a'])) {
    if (link.tag.length > 2000) continue;
    const inner = html.slice(link.end, link.end + 604);
    const close = inner.search(/<\/a>/i);
    if (close < 0) continue;
    const m = [link.tag, link.tag.slice(2, -1), inner.slice(0, close)];
    const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1]);
    const raw = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').replace(/&amp;/gi, '&').trim();
    if (!raw || raw.startsWith('#')) continue;
    let u: URL;
    try {
      u = new URL(raw, pageUrl);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' || u.username || !onDomains(u.hostname, domains)) continue;
    // "#/login" is a real page in some web apps; other fragments are positions.
    if (!u.hash.startsWith('#/')) u.hash = '';
    if (u.href === new URL(pageUrl).href) continue;
    const label = words(m[2].replace(/<[^>]+>/g, ' '));
    // Long labels are usually news headlines.
    if (!label || label.length > 40 || !(re.test(label) || (intent === 'login' && PORTAL.test(label)))) continue;
    if (INTERNAL.test(label) || INTERNAL.test(words(`${u.hostname} ${u.pathname}`))) continue;
    // The same link is often repeated in menus and footers.
    const same = [...found].some(([k, v]) => k === u.href || (new URL(k).hostname === u.hostname && v.toLowerCase() === label.toLowerCase()));
    if (!same) found.set(u.href, label);
  }
  return [...found].map(([url, linkText]) => ({ url, linkText }));
}
