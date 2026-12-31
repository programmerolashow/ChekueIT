/**
 * Shared logic for the extension, bundled from ChekueIT's own server modules so
 * normalisation and look-alike detection are identical to the website.
 */
import { isPrivatePage, judgePage, shownElsewhere } from '../../../src/server/pageSignals.ts';
import { readLink, type LinkReading } from '../../../src/server/linkSignals.ts';
import { normaliseIndicator } from '../../../src/server/community/indicators.ts';
import { findLookalike, KNOWN_BRANDS, splitHost, type KnownBrand, type LookalikeMatch } from '../../../src/server/identity/lookalike.ts';

export { isPrivatePage, judgePage, readLink, shownElsewhere };
export type { KnownBrand, LinkReading, LookalikeMatch };

/** Hashes a page could match in the confirmed-scam list: its URL, its host and parent domains. */
export function candidateHashes(pageUrl: string): string[] {
  const out = new Set<string>();
  try {
    const u = new URL(pageUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return [];
    try {
      out.add(normaliseIndicator('url', pageUrl).hash);
    } catch {
      /* not a web address */
    }
    const labels = u.hostname.replace(/^www\./, '').split('.');
    for (let i = 0; i <= labels.length - 2 && i < 4; i++) {
      try {
        out.add(normaliseIndicator('domain', labels.slice(i).join('.')).hash);
      } catch {
        /* skip */
      }
    }
  } catch {
    return [];
  }
  return [...out];
}

export function lookalikeFor(pageUrl: string, brands: KnownBrand[]): LookalikeMatch | null {
  try {
    const u = new URL(pageUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    // The curated list is already inside findLookalike; brands here add verified organisations.
    return findLookalike(u.hostname, brands);
  } catch {
    return null;
  }
}

export const registrableOf = (host: string) => splitHost(host).registrable;

/** An address known to belong to the organisation itself: nothing to look up. */
export const isKnownOfficial = (host: string, extra: KnownBrand[]) =>
  [...extra, ...KNOWN_BRANDS].some((b) => b.domains.some((d) => host === d || host.endsWith(`.${d}`)));
