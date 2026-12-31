/**
 * ChekueIT-verified organisations as lookalike targets: a site imitating an
 * issuer we have verified is flagged like one imitating a bank.
 * Cached per isolate for 5 minutes; failures fall back to the static list.
 */
import { db, isDbConfigured } from '../db.ts';
import { splitHost, type KnownBrand } from './lookalike.ts';

let cache: { at: number; brands: KnownBrand[] } | null = null;
const TTL_MS = 5 * 60 * 1000;

const cleanDomain = (d: unknown): string | null => {
  if (typeof d !== 'string') return null;
  const host = d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
};

export async function loadVerifiedBrands(): Promise<KnownBrand[]> {
  if (!isDbConfigured()) return [];
  if (cache && Date.now() - cache.at < TTL_MS) return cache.brands;
  try {
    const rows = (await db()`
      SELECT COALESCE(o.display_name, o.name) AS name, o.official_domain, o.reviewed_at,
             COALESCE((SELECT jsonb_agg(d) FROM issuer_profiles p, jsonb_array_elements_text(p.approved_definition->'domains') d
                       WHERE p.org_id = o.id AND p.status <> 'suspended' AND p.approved_definition IS NOT NULL), '[]'::jsonb) AS profile_domains
      FROM organizations o
      WHERE o.verification_status = 'verified'
      LIMIT 1000`) as Array<{ name: string; official_domain: string | null; reviewed_at: string | Date | null; profile_domains: unknown[] }>;
    const brands: KnownBrand[] = [];
    for (const r of rows) {
      const domains = Array.from(
        new Set([r.official_domain, ...(Array.isArray(r.profile_domains) ? r.profile_domains : [])].map(cleanDomain).filter((d): d is string => !!d)),
      );
      if (!domains.length) continue;
      const tokens = Array.from(new Set(domains.map((d) => splitHost(d).label).filter((t) => t.length >= 5)));
      brands.push({ name: r.name, tokens, domains, category: 'fintech', verified: true, verifiedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null });
    }
    cache = { at: Date.now(), brands };
    return brands;
  } catch {
    return cache?.brands ?? [];
  }
}
