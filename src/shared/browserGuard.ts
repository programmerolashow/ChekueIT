/** Shapes shared by the Browser Guard extension, its API and the website. */

export type GuardReason = 'active' | 'no_subscription' | 'plan_not_included' | 'expired' | 'payment_failed' | 'suspended';

export interface GuardAccess {
  /** Full protection. Without it an account still has link checks, Sentry and the list of confirmed scams. */
  allowed: boolean;
  reason: GuardReason;
  /** The plan that gives access, or the plan the person is on now. */
  planName: string;
  /** Set when access comes from an organisation's plan. */
  teamName: string | null;
  /** End of the paid period, for people who pay themselves. */
  periodEndIso: string | null;
  /** The plan ends then instead of renewing. */
  endsThen: boolean;
}

export interface GuardUsage {
  /** Checks left this month, own and team together. null = no limit. */
  checks: { used: number; limit: number | null; remaining: number | null; resetsAtIso: string };
  sentry: { used: number; limit: number | null; remaining: number | null; resetsAtIso: string };
  siteChecks: { used: number; limit: number };
}

export interface GuardAccount {
  account: { email: string; name: string };
  deviceId: string;
  access: GuardAccess;
  /** null only until the server has answered. */
  usage: GuardUsage | null;
}

/** The account's own checks, counted for the extension's dashboard. */
export interface GuardSummary {
  days: number;
  total: number;
  /** High or critical risk. */
  risky: number;
  /** Checks that could not tell. */
  unsure: number;
  byType: Record<string, number>;
}

/**
 * Result of the automatic check of a website's name.
 *  danger:  a threat source lists it, or strong signs of imitation together with a new or reported address
 *  caution: warning signs that are not proof
 *  none:    nothing known against it. Never means "safe"
 *  unknown: too few sources answered to say anything
 */
export type SiteLevel = 'danger' | 'caution' | 'none' | 'unknown';

export interface SiteScan {
  host: string;
  level: SiteLevel;
  /** 0 to 100. null when there is too little to go on. */
  score: number | null;
  reasons: string[];
  sources: Array<{ name: string; status: 'clean' | 'malicious' | 'suspicious' | 'unknown' | 'unavailable' | 'unconfigured' }>;
  domainAgeDays: number | null;
  registrar: string | null;
  lookalike: { brand: string; officialDomains: string[]; evidence: string } | null;
  /** Google asks for its name to be shown when its list is the reason. */
  googleAdvisory: boolean;
  /** ChekueIT moderators confirmed it as a scam. These stay blocked. */
  confirmed?: true;
  checkedAtIso: string;
}

export const MAX_BROWSERS = 5;
/** A browser unused for this long has to be connected again. */
export const IDLE_DAYS = 90;

const LOCAL_SUFFIX = /\.(local|localhost|internal|intranet|lan|home|corp|private|test|invalid|example|onion|arpa)$/;

/** The site name to check, or null when it is not a public website (never sent anywhere). */
export function publicHost(raw: string): string | null {
  let host: string;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    host = u.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
  if (!host || host.length > 253 || host.includes(':') || host.startsWith('[')) return null;
  if (/^[\d.]+$/.test(host)) return privateIpv4(host) ? null : host;
  if (!host.includes('.') || LOCAL_SUFFIX.test(host) || !/^[a-z0-9._-]+$/.test(host)) return null;
  return host;
}

function privateIpv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n > 255)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** The address without its query, fragment and sign-in part: what Sentry may be told about the open page. */
export function bareUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !publicHost(u.hostname)) return null;
    return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 2048);
  } catch {
    return null;
  }
}
