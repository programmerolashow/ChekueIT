/**
 * Community intelligence as a threat-intel provider result.
 *   confirmed (moderator-confirmed)  → "malicious"
 *   corroborated (several reporters) → "unknown" with an explanation: shown, never scored
 *   lookup failed                    → "unavailable"
 *   nothing found                    → no row at all, so absence never counts toward "safe"
 */
import { db, isDbConfigured } from '../db.ts';
import type { ThreatProviderResult } from '../../types/security.ts';
import { lookupCommunity, type IndicatorKind } from './indicators.ts';

export const COMMUNITY_PROVIDER = 'ChekueIT Community';

export async function communityIntel(candidates: Array<{ kind: IndicatorKind; value: string }>): Promise<ThreatProviderResult | null> {
  if (!isDbConfigured() || !candidates.length) return null;
  let hits;
  try {
    hits = await lookupCommunity(db() as never, candidates);
  } catch (e) {
    console.error('[community] lookup failed:', e);
    return { provider: COMMUNITY_PROVIDER, configured: true, status: 'unavailable', details: 'Community reports could not be read this time, so they were not checked.', checkedAt: new Date().toISOString() };
  }
  if (!hits.length) return null;
  const checkedAt = new Date().toISOString();
  const confirmed = hits.filter((h) => h.status === 'confirmed');
  if (confirmed.length) {
    const h = confirmed[0];
    return {
      provider: COMMUNITY_PROVIDER,
      configured: true,
      status: 'malicious',
      details: `ChekueIT moderators confirmed community reports about ${h.value} (${h.reporters} reporter${h.reporters === 1 ? '' : 's'}${h.category ? `, ${h.category.replace(/_/g, ' ')}` : ''}).`,
      checkedAt,
    };
  }
  const h = hits[0];
  return {
    provider: COMMUNITY_PROVIDER,
    configured: true,
    status: 'unknown',
    details: `${h.reporters} people have reported ${h.value}; the reports are awaiting moderator review and are not counted as evidence yet.`,
    checkedAt,
  };
}
