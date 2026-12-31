/**
 * ChekueIT Destination Intelligence (CDI): the shared contract and rules.
 *
 * Answers "where does this lead, why does it matter, and what is the safe way
 * there?" for link checks, QR codes, Sentry, Browser Guard and the public API.
 * Pure: no network, no Node imports, so the browser and the Worker share it.
 * The facts come from src/server/urlAnalyzer.ts; official websites come only
 * from src/server/destination/official.ts, never from AI output.
 */
import type { RedirectHop, ScoreFactor, UrlAnalysisReport } from '../types/security.ts';

export type DestinationType = 'website' | 'payment' | 'wifi' | 'contact' | 'phone' | 'sms' | 'email' | 'text';

export type DestinationResolution =
  | 'resolved'
  | 'not_reached'
  | 'too_many_redirects'
  | 'redirect_loop'
  | 'blocked'
  | 'invalid'
  | 'not_a_link';

export interface RedirectFlag {
  code: 'shortener' | 'cross_domain' | 'https_downgrade' | 'long_chain' | 'loop' | 'limit' | 'ip_hop' | 'page_redirect';
  text: string;
  severity: 'info' | 'warning';
}

export type OfficialSource = 'verified_organisation' | 'known_organisation';

export interface OfficialDestination {
  organisation: string;
  /** The organisation's website. */
  url: string;
  domain: string;
  /** The exact matching page, only when the organisation's own site links to it and it answers. */
  page: { url: string; label: string; linkText: string } | null;
  /** Other pages on the official site that match just as well, for the person to choose from. */
  otherPages: Array<{ url: string; linkText: string }>;
  /** Said when a specific page was wanted but only the main website could be verified. */
  pageNote: string | null;
  /** Other websites of the same organisation. */
  otherWebsites: string[];
  /** What establishes that this website is official. */
  evidence: string[];
  source: OfficialSource;
  /** When a ChekueIT administrator last reviewed the organisation. Null for the built-in list. */
  verifiedAt: string | null;
  /** Why this organisation was matched. */
  reason: string;
}

/**
 * open: nothing found. acknowledge: the person must accept the risk first.
 * blocked: ChekueIT offers no way to open it.
 */
export type OpenPolicy = 'open' | 'acknowledge' | 'blocked' | 'not_applicable';

export interface DomainRecord {
  /** The registrable domain the record is about. */
  domain: string;
  available: boolean;
  registeredAt: string | null;
  expiresAt: string | null;
  ageDays: number | null;
  registrar: string | null;
  nameservers: string[];
  ipAddresses: string[];
}

export interface PagePreview {
  inspected: boolean;
  title: string | null;
  description: string | null;
  siteName: string | null;
  httpStatus: number | null;
  /** Why there is no preview. */
  reason: string | null;
}

export interface Destination {
  version: 1;
  type: DestinationType;
  /** Normalised form of what was submitted. Null when it is not a link. */
  normalisedUrl: string | null;
  /** Where the link ends. Null whenever that could not be established. */
  resolvedUrl: string | null;
  domain: string | null;
  resolution: DestinationResolution;
  resolutionText: string;
  redirectCount: number;
  crossDomain: boolean;
  redirectFlags: RedirectFlag[];
  /** The known or verified organisation that owns the destination's domain. */
  belongsTo: { organisation: string; source: OfficialSource } | null;
  official: OfficialDestination | null;
  /** none_found: we looked and could not verify one. not_needed: nothing suggested it was. */
  officialStatus: 'suggested' | 'none_found' | 'not_needed';
  openPolicy: OpenPolicy;
  domainRecord: DomainRecord | null;
  preview: PagePreview | null;
  /** What this check could not establish. */
  limitations: string[];
  checkedAt: string;
}

export const UNRESOLVED_TEXT = 'Destination could not be reliably determined.';
export const NO_OFFICIAL_TEXT = 'No verified official destination found.';
export const MAX_REDIRECTS = 5;

const RESOLUTION_TEXT: Record<DestinationResolution, string> = {
  resolved: 'ChekueIT followed the link to its final address without opening it on your device.',
  not_reached: `${UNRESOLVED_TEXT} The website did not respond.`,
  too_many_redirects: `${UNRESOLVED_TEXT} The link was still redirecting after ${MAX_REDIRECTS} redirects.`,
  redirect_loop: `${UNRESOLVED_TEXT} The link redirects in a circle.`,
  blocked: `${UNRESOLVED_TEXT} It points to a private or restricted address, so ChekueIT did not follow it.`,
  invalid: `${UNRESOLVED_TEXT} This is not a valid web address.`,
  not_a_link: 'This code does not contain a web link, so there is no website to visit.',
};

export const DESTINATION_TYPE_LABEL: Record<DestinationType, string> = {
  website: 'Website',
  payment: 'Payment',
  wifi: 'Wi-Fi network',
  contact: 'Contact card',
  phone: 'Phone number',
  sms: 'Text message',
  email: 'Email',
  text: 'Text',
};

const KIND_TYPE: Record<string, DestinationType> = {
  url: 'website', emv_merchant: 'payment', payment_uri: 'payment', wifi: 'wifi', vcard: 'contact', phone: 'phone', sms: 'sms', email: 'email', text: 'text',
};

export const OFFICIAL_SOURCE_LABEL: Record<OfficialSource, string> = {
  verified_organisation: 'Organisation verified by ChekueIT',
  known_organisation: "On ChekueIT's list of well-known organisations",
};

/** Only http and https may ever become a clickable link. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

const SECOND_LEVEL = new Set(['co', 'com', 'gov', 'edu', 'org', 'net', 'ac', 'sch', 'mil', 'ltd', 'plc', 'nom', 'name', 'mobi', 'info', 'or', 'ne', 'go', 'gob', 'gouv', 'govt', 'gub', 'nhs', 'nic', 'bank']);
/** Registrable domain (country suffixes handled; not a full public suffix list). */
export function registrable(host: string): string {
  const l = host.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  const n = l.length >= 3 && l[l.length - 1].length === 2 && SECOND_LEVEL.has(l[l.length - 2]) ? 3 : 2;
  return l.slice(-n).join('.');
}

const isRedirect = (h: RedirectHop) => h.statusCode >= 300 && h.statusCode < 400;
const protocol = (u: string) => {
  try {
    return new URL(u).protocol;
  } catch {
    return '';
  }
};

export function resolutionOf(r: Pick<UrlAnalysisReport, 'payloadType' | 'verificationStatus' | 'ssrfBlocked' | 'ssrfReason' | 'redirectChain' | 'finalUrl' | 'redirectLoop'>): DestinationResolution {
  if (r.payloadType !== 'url') return 'not_a_link';
  if (r.verificationStatus === 'ANALYSIS FAILED') return 'invalid';
  if (r.ssrfBlocked) return 'blocked';
  if (r.redirectLoop) return 'redirect_loop';
  const chain = r.redirectChain ?? [];
  const last = chain[chain.length - 1];
  if (last && isRedirect(last)) {
    // The next address was never opened: either the budget ran out or it does not exist.
    return r.ssrfReason || last.url === r.finalUrl ? 'not_reached' : 'too_many_redirects';
  }
  if (!last || last.statusCode === 0) return 'not_reached';
  return 'resolved';
}

export function redirectFlags(r: Pick<UrlAnalysisReport, 'inputUrl' | 'finalUrl' | 'redirectChain' | 'forensics'>, resolution: DestinationResolution, pageRedirect?: string | null): RedirectFlag[] {
  const chain = r.redirectChain ?? [];
  const flags: RedirectFlag[] = [];
  if (r.forensics?.isShortener) flags.push({ code: 'shortener', severity: 'info', text: 'It starts with a link shortener, which hides the real address.' });
  const path = [...chain.map((h) => h.url), ...(chain.length && chain[chain.length - 1].url !== r.finalUrl ? [r.finalUrl] : [])];
  const hosts = path.map((u) => {
    try {
      return registrable(new URL(u).hostname);
    } catch {
      return '';
    }
  }).filter(Boolean);
  if (new Set(hosts).size > 1) flags.push({ code: 'cross_domain', severity: r.forensics?.isShortener && new Set(hosts).size === 2 ? 'info' : 'warning', text: `It moves from ${hosts[0]} to a different website, ${hosts[hosts.length - 1]}.` });
  if (path.some((u, i) => i > 0 && protocol(path[i - 1]) === 'https:' && protocol(u) === 'http:')) {
    flags.push({ code: 'https_downgrade', severity: 'warning', text: 'It moves from a secure connection to one that is not encrypted.' });
  }
  if (chain.slice(1).some((h) => /^[\d.]+$/.test(h.host) || h.host.startsWith('['))) flags.push({ code: 'ip_hop', severity: 'warning', text: 'It passes through a raw IP address instead of a named website.' });
  if (resolution === 'redirect_loop') flags.push({ code: 'loop', severity: 'warning', text: 'It redirects in a circle and never arrives.' });
  else if (resolution === 'too_many_redirects') flags.push({ code: 'limit', severity: 'warning', text: `It was still redirecting after ${MAX_REDIRECTS} redirects.` });
  else if (chain.filter(isRedirect).length >= 3) flags.push({ code: 'long_chain', severity: 'warning', text: `It passes through ${chain.filter(isRedirect).length} redirects before it arrives.` });
  if (pageRedirect) flags.push({ code: 'page_redirect', severity: 'warning', text: `The page itself then sends visitors to ${pageRedirect}. ChekueIT did not follow that step.` });
  return flags;
}

export function openPolicyFor(r: Pick<UrlAnalysisReport, 'payloadType' | 'verificationStatus' | 'riskScore' | 'threatIntel' | 'ssrfBlocked'>, resolution: DestinationResolution): OpenPolicy {
  if (r.payloadType !== 'url') return 'not_applicable';
  if (resolution === 'blocked' || resolution === 'invalid' || r.ssrfBlocked) return 'blocked';
  if (r.verificationStatus === 'HIGH RISK' || r.riskScore >= 60 || r.threatIntel?.some((t) => t.status === 'malicious')) return 'blocked';
  // Anything we could not finish checking is a risk the person has to accept, not a pass.
  return r.verificationStatus === 'SAFE INDICATORS' && resolution === 'resolved' ? 'open' : 'acknowledge';
}

export interface DestinationContext {
  official?: OfficialDestination | null;
  belongsTo?: Destination['belongsTo'];
  /** Why the page itself could not be read, when it could not. */
  notRead?: string | null;
  domainRecord?: DomainRecord | null;
  preview?: PagePreview | null;
  pageRedirect?: string | null;
}

/** Assembles the destination view from a finished report. Nothing here reads AI text. */
export function buildDestination(r: UrlAnalysisReport, ctx: DestinationContext = {}): Destination {
  const resolution = resolutionOf(r);
  const isLink = r.payloadType === 'url';
  const flags = isLink ? redirectFlags(r, resolution, ctx.pageRedirect) : [];
  const risky = isLink && (r.verificationStatus === 'SUSPICIOUS' || r.verificationStatus === 'HIGH RISK');
  const official = isLink ? (ctx.official ?? null) : null;
  const limitations: string[] = [];
  if (isLink && ctx.notRead) limitations.push(ctx.notRead);
  if (isLink && resolution === 'resolved') {
    limitations.push('Pages can redirect again using scripts, or show different content to different visitors. ChekueIT does not run page scripts.');
    if (r.tls?.valid) limitations.push('A secure (HTTPS) connection protects your data in transit. It does not prove who runs the website.');
  }
  if (isLink && ctx.domainRecord && !ctx.domainRecord.available) limitations.push('Domain registration information is unavailable. That is not evidence of fraud.');
  if (isLink && r.intelCoverage && r.intelCoverage.answered < r.intelCoverage.total) {
    limitations.push(`${r.intelCoverage.answered} of ${r.intelCoverage.total} threat sources gave an answer.`);
  }
  if (!isLink) limitations.push('ChekueIT can read this content but cannot confirm who created it.');
  return {
    version: 1,
    type: isLink ? 'website' : (KIND_TYPE[r.payloadDetails?.kind ?? ''] ?? 'text'),
    normalisedUrl: isLink && resolution !== 'invalid' ? r.inputUrl : null,
    resolvedUrl: resolution === 'resolved' ? r.finalUrl : null,
    domain: resolution === 'resolved' ? r.destinationDomain : null,
    resolution,
    resolutionText: RESOLUTION_TEXT[resolution],
    redirectCount: isLink ? (r.redirectChain ?? []).filter(isRedirect).length : 0,
    crossDomain: flags.some((f) => f.code === 'cross_domain'),
    redirectFlags: flags,
    belongsTo: resolution === 'resolved' ? (ctx.belongsTo ?? null) : null,
    official,
    officialStatus: official ? 'suggested' : risky ? 'none_found' : 'not_needed',
    openPolicy: openPolicyFor(r, resolution),
    domainRecord: ctx.domainRecord ?? null,
    preview: ctx.preview ?? null,
    limitations,
    checkedAt: r.timestamp,
  };
}

/* ------------------------------------------------------ Why it matters */

const WHY: Record<string, string> = {
  Impersonation: 'Scammers copy the names of trusted organisations so people hand over passwords or money without checking.',
  'Threat Intelligence': 'A security source has already recorded this address as harmful.',
  'Context Verification': 'The link does not lead where it claims to, which is common in phishing.',
  'Network Safety': 'ChekueIT could not inspect this address normally, so its content is unknown.',
  'Transport Security': 'Other people on the network could read or change what you send to this website.',
  'Redirect Behavior': 'Several redirects can be used to hide the real destination from people and security tools.',
  'Deceptive Syntax': 'The address is written so that it looks like it belongs to someone else.',
  'Domain Reputation': 'Addresses with this ending are cheap and are often used for short-lived scam sites.',
  'Domain Age': 'Most scam websites are only days or weeks old. A new website is not always bad, but it has no track record.',
  'Page Content': 'The page asks for information that could be used to get into your accounts or take your money.',
  'URL Structure': 'The address hides or carries information that makes it harder to see where it really goes.',
  'Payment Security': 'Money sent to the wrong person is very hard to get back.',
  'AI Threat Analysis': 'The wording and layout look similar to known phishing pages. This is an opinion, not proof.',
  'Structural Integrity': 'A broken address cannot be checked and may be a trick or a typing mistake.',
};

export interface Finding {
  title: string;
  evidence: string;
  why: string;
  /** confirmed: a threat source or a moderator recorded it. warning: a sign, not proof. */
  strength: 'confirmed' | 'warning';
  severity: ScoreFactor['severity'];
  impact: number;
}

export function explainFindings(factors: ScoreFactor[] | undefined, max = 5): Finding[] {
  return [...(factors ?? [])]
    .filter((f) => f.impact > 0 && f.severity !== 'info')
    .sort((a, b) => b.impact - a.impact)
    .slice(0, max)
    .map((f) => ({
      title: f.factor,
      evidence: f.evidence,
      why: WHY[f.category] ?? 'This is unusual for a trustworthy website.',
      strength: f.category === 'Threat Intelligence' && f.severity === 'critical' ? 'confirmed' : 'warning',
      severity: f.severity,
      impact: f.impact,
    }));
}

/* ------------------------------------------------ Privacy: public copies */

const HIDDEN = 'hidden';
/** Long mixed letters-and-digits path parts are usually reset or session tokens. */
const TOKEN_SEGMENT = /^(?=.*\d)(?=.*[a-z])[A-Za-z0-9_\-.~%=]{24,}$/i;

function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.username || u.password) {
      u.username = HIDDEN;
      u.password = '';
    }
    for (const k of new Set(u.searchParams.keys())) u.searchParams.set(k, HIDDEN);
    if (u.hash.length > 1) u.hash = HIDDEN;
    u.pathname = u.pathname.split('/').map((s) => (TOKEN_SEGMENT.test(s) ? HIDDEN : s)).join('/');
    return u.href;
  } catch {
    return raw.replace(/[?#].*$/, `?${HIDDEN}`);
  }
}

/** Hides query values, fragments, sign-in details and token-like path parts in every link inside a text. */
export function redactText(s: string): string {
  return s
    .replace(/^(WIFI:.*?\bP:)((?:\\.|[^;\\])*)/is, `$1${HIDDEN}`)
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, redactUrl)
    // Links written without http:// ("site.com/reset?token=abc").
    .replace(/(^|[\s"'(])((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s"'<>?#]*)?)[?#][^\s"'<>]+/gi, `$1$2?${HIDDEN}`);
}

/** Deep copy of a report that is safe to publish. */
export function redactForSharing<T>(value: T): T {
  if (typeof value === 'string') return redactText(value) as T;
  if (Array.isArray(value)) return value.map(redactForSharing) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactForSharing(v)])) as T;
  return value;
}
