/** Digital Identity & Impersonation Checker report (server: src/server/identity/checker.ts). */
import type { ThreatProviderResult, UrlForensicSignals } from './security';

export type IdentityClassification = 'confirmed' | 'unverified' | 'suspicious' | 'impersonating';

export interface IdentityFinding {
  source: 'official_domain' | 'lookalike' | 'domain_age' | 'certificates' | 'threat_intel' | 'email' | 'message' | 'claim';
  severity: 'positive' | 'info' | 'warning' | 'danger';
  title: string;
  detail: string;
}

export interface IdentityReport {
  referenceId: string;
  timestamp: string;
  input: { website?: string; email?: string; displayName?: string; claimedOrganization?: string; messageExcerpt?: string };
  claimedIdentity: { name: string; officialDomains: string[]; verifiedByChekueIT: boolean } | null;
  examined: { websiteDomain?: string; emailDomain?: string };
  classification: IdentityClassification;
  confidence: 'low' | 'medium' | 'high';
  summary: string;
  findings: IdentityFinding[];
  lookalike: UrlForensicSignals['lookalike'];
  domainAgeDays: number | null;
  certificateFirstSeen: string | null;
  threatIntel: ThreatProviderResult[];
  nextSteps: string[];
  /** What this check cannot establish, stated plainly. */
  limits: string[];
}
