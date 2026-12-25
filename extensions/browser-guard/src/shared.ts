/**
 * Shared logic for the extension, bundled from ChekueIT's own server modules so
 * normalisation and look-alike detection are identical to the website.
 */
import { normaliseIndicator } from '../../../src/server/community/indicators.ts';
import { NO_OFFICIAL_TEXT, safeHref } from '../../../src/shared/destination.ts';
import { findLookalike, type KnownBrand, type LookalikeMatch } from '../../../src/server/identity/lookalike.ts';

export type { KnownBrand, LookalikeMatch };
export { NO_OFFICIAL_TEXT, safeHref };

export const SERVERS = {
  production: 'https://chekueit.olanrewajuillias.workers.dev',
  local: 'http://localhost:3000',
} as const;
export type ServerId = keyof typeof SERVERS;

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

export type LocalVerdict =
  | { kind: 'confirmed_scam' }
  | { kind: 'lookalike'; match: LookalikeMatch }
  | { kind: 'none' }
  | { kind: 'not_web' };

export interface CheckSummary {
  url: string;
  at: number;
  referenceId: string;
  status: string;
  score: number;
  verdictLabel: string;
  tone: 'low' | 'moderate' | 'elevated' | 'high' | 'critical' | 'neutral';
  summary: string;
  findings: string[];
  actions: string[];
  leadsTo?: string;
  redirects?: string[];
  noOfficialFound?: boolean;
  official?: { organisation: string; url: string; label: string; note: string | null; evidence: string[] } | null;
  /** Where to report the link. Set for risky results. */
  reportUrl?: string;
}

const QR_LABEL: Record<string, string> = {
  no_known_threats: 'No known threats detected',
  suspicious_destination: 'Suspicious destination',
  known_malicious: 'Known malicious destination',
  redirect_needs_inspection: 'Redirect needs further inspection',
  unable_to_verify: 'Unable to verify',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function summariseReport(url: string, r: any): CheckSummary {
  const score = Number(r.riskScore) || 0;
  const tone: CheckSummary['tone'] =
    r.qrVerdict === 'known_malicious' ? 'critical' : r.qrVerdict === 'unable_to_verify' ? 'neutral' : score >= 80 ? 'critical' : score >= 60 ? 'high' : score >= 40 ? 'elevated' : score >= 20 ? 'moderate' : 'low';
  const d = r.destination;
  const o = d?.official;
  const officialUrl = safeHref(o?.page?.url ?? o?.url);
  const factors = Array.isArray(r.scoreFactors) ? [...r.scoreFactors].sort((a, b) => b.impact - a.impact) : [];
  return {
    url,
    at: Date.now(),
    referenceId: String(r.referenceId ?? ''),
    status: String(r.verificationStatus ?? ''),
    score,
    verdictLabel: (r.qrVerdict && QR_LABEL[r.qrVerdict]) || String(r.verificationStatus ?? 'Checked'),
    tone,
    summary: String(r.summary ?? ''),
    findings: factors.slice(0, 4).map((f) => `${f.factor}: ${f.evidence}`.slice(0, 220)),
    actions: Array.isArray(r.recommendedActions) ? r.recommendedActions.slice(0, 3).map(String) : [],
    leadsTo: d ? String(d.domain ?? d.resolutionText) : undefined,
    redirects: Array.isArray(d?.redirectFlags) ? d.redirectFlags.map((f: { text: string }) => String(f.text)) : [],
    noOfficialFound: d?.officialStatus === 'none_found',
    official: o && officialUrl ? { organisation: String(o.organisation), url: officialUrl, label: o.page ? String(o.page.label) : 'website', note: o.pageNote ?? null, evidence: (o.evidence ?? []).map(String) } : null,
  };
}
