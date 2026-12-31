/**
 * ChekueIT Browser Guard: who has full protection, and the automatic website check.
 * Every account can use the basics (src/worker/extensionRoutes.ts lists them).
 *
 * Full protection follows the plan in force (effective_plan_id: paid, past due inside
 * the grace period, or given by an administrator), or the paid plan of the
 * organisation the person works in. api_plans.browser_guard says which plans
 * include it; the database refuses it on a free plan. Every administrator has it
 * too, whatever their role or plan (owner's decision, 2026-12-29). The role is
 * read from admin_roles each time, so it ends when the role does.
 */
import crypto from 'node:crypto';
import { parse } from 'tldts';
import { publicHost, type GuardAccess, type GuardReason, type GuardUsage, type SiteLevel, type SiteScan } from '../shared/browserGuard.ts';
import type { ThreatProviderResult } from '../types/security.ts';
import { lookupCommunity } from './community/indicators.ts';
import { db } from './db.ts';
import { findLookalike, KNOWN_BRANDS, splitHost } from './identity/lookalike.ts';
import { loadVerifiedBrands } from './identity/verifiedBrands.ts';
import { getSettings } from './settings.ts';
import { lookupRdapDomainAge, runThreatIntelligence } from './threatIntel.ts';
import { appUsageFor, dayPeriod, sentryUsageFor, teamPlanFor, teamUsageFor, usedIn } from './usage.ts';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export async function guardAccess(uid: string): Promise<GuardAccess> {
  const sql = db();
  const [[own], team, [sub], [admin]] = await Promise.all([
    sql`SELECT name, browser_guard, is_default FROM api_plans WHERE id = effective_plan_id(${uid})`,
    teamPlanFor(uid),
    sql`SELECT s.status, s.current_period_end, s.cancel_at_period_end, p.name, p.id = effective_plan_id(${uid}) AS in_force
        FROM subscriptions s JOIN api_plans p ON p.id = s.plan_id WHERE s.user_id = ${uid}`,
    sql`SELECT 1 FROM admin_roles WHERE user_id = ${uid}`,
  ]);
  const planName = String(own?.name ?? 'Free');
  if (own?.browser_guard === true) {
    const mine = sub?.in_force === true;
    return { allowed: true, reason: 'active', planName, teamName: null, periodEndIso: mine ? iso(sub.current_period_end) : null, endsThen: mine && sub.cancel_at_period_end === true };
  }
  if (team) {
    const [p] = await sql`SELECT browser_guard FROM api_plans WHERE id = ${team.planId}`;
    if (p?.browser_guard === true) return { allowed: true, reason: 'active', planName: team.planName, teamName: team.orgName, periodEndIso: null, endsThen: false };
  }
  if (admin) return { allowed: true, reason: 'active', planName: 'Administrator access', teamName: null, periodEndIso: null, endsThen: false };
  let reason: GuardReason = 'no_subscription';
  if (own && own.is_default !== true) reason = 'plan_not_included';
  else if (sub?.status === 'suspended') reason = 'suspended';
  else if (sub?.status === 'past_due') reason = 'payment_failed';
  else if (sub) reason = 'expired';
  return { allowed: false, reason, planName, teamName: null, periodEndIso: null, endsThen: false };
}

/** The same counters as the website: using the extension never adds or doubles an allowance. */
export async function guardUsage(uid: string, isAdmin: boolean): Promise<GuardUsage> {
  const [own, team, sentry, sites, settings] = await Promise.all([
    appUsageFor(uid), teamUsageFor(uid), sentryUsageFor(uid, isAdmin), usedIn(siteSubject(uid), dayPeriod()), getSettings(),
  ]);
  const parts = [own, ...(team ? [team] : [])];
  const unlimited = isAdmin || parts.some((p) => p.limit === null);
  return {
    checks: {
      used: parts.reduce((n, p) => n + p.used, 0),
      limit: unlimited ? null : parts.reduce((n, p) => n + p.limit!, 0),
      remaining: unlimited ? null : parts.reduce((n, p) => n + Math.max(0, p.limit! - p.used), 0),
      resetsAtIso: own.resetsAtIso,
    },
    sentry,
    siteChecks: { used: sites, limit: settings.guard_daily_site_checks },
  };
}

/* ------------------------------------------------ Automatic website check */

export const siteSubject = (uid: string) => `guard:${uid}`;

/** Takes one automatic check from today's allowance. These never use up the plan's monthly checks. */
export async function takeSiteCheck(uid: string): Promise<boolean> {
  const limit = (await getSettings()).guard_daily_site_checks;
  if (limit <= 0) return false;
  const rows = await db()`
    INSERT INTO usage_counters AS c (subject, period, used) VALUES (${siteSubject(uid)}, ${dayPeriod()}, 1)
    ON CONFLICT (subject, period) DO UPDATE SET used = c.used + 1, updated_at = now() WHERE c.used < ${limit}
    RETURNING used`;
  return rows.length > 0;
}

const YOUNG_DAYS = 30;
const SETTLED_DAYS = 365;

export interface SiteEvidence {
  host: string;
  confirmed: boolean;
  lookalike: SiteScan['lookalike'] & { strength?: 'high' | 'medium' } | null;
  intel: ThreatProviderResult[];
  domainAgeDays: number | null;
  registrar: string | null;
  minProviders: number;
  /** One customer's own address on a hosting platform (name.github.io), so a listing is about that customer. */
  hosted?: boolean;
}

/**
 * Turns evidence into one level. Kept strict, because "danger" interrupts someone's
 * browsing: a list that only names other pages on the same site is not enough
 * by itself (large sites always have a few), and one VirusTotal vendor is not either.
 */
export function judgeSite(e: SiteEvidence): Omit<SiteScan, 'checkedAtIso'> {
  const reasons: string[] = [];
  const { host, lookalike, domainAgeDays: age } = e;
  const listed = e.intel.filter((r) => r.status === 'malicious' && r.provider !== 'VirusTotal v3');
  const hints = e.intel.filter((r) => r.status === 'suspicious' || (r.status === 'malicious' && r.provider === 'VirusTotal v3'));
  const young = !e.hosted && age !== null && age < YOUNG_DAYS;
  // An established site with a few bad pages is not itself a bad site.
  const hintCounts = hints.length > 0 && (e.hosted === true || (age !== null && age < SETTLED_DAYS));

  if (e.confirmed) reasons.push('ChekueIT moderators confirmed this website as a scam.');
  for (const r of listed) {
    const about = /SOCIAL_ENGINEERING/.test(r.details) ? ' for phishing or deception' : /MALWARE/.test(r.details) ? ' for harmful software' : /UNWANTED/.test(r.details) ? ' for unwanted software' : '';
    reasons.push(`${r.provider} lists this website as dangerous${about}.`);
  }
  if (lookalike) reasons.push(lookalike.evidence);
  if (hintCounts || (lookalike && hints.length)) for (const r of hints) reasons.push(`${r.provider}: ${r.details}`);
  if (young) reasons.push(`This web address was registered ${age} day${age === 1 ? '' : 's'} ago. Many new sites are honest, but scam sites are usually new.`);
  const literalIp = /^[\d.]+$/.test(host);
  if (literalIp) reasons.push('The site uses a number instead of a name. Real organisations rarely do.');

  let level: SiteLevel;
  let score: number | null;
  const answered = e.intel.filter((r) => r.status === 'clean' || r.status === 'suspicious' || r.status === 'malicious').length;
  if (e.confirmed || listed.length) [level, score] = ['danger', 95];
  else if (lookalike && (hints.length || (young && lookalike.strength === 'high'))) [level, score] = ['danger', 80];
  else if (lookalike) [level, score] = ['caution', lookalike.strength === 'high' ? 60 : 50];
  else if (hintCounts) [level, score] = ['caution', young ? 65 : 50];
  else if (literalIp) [level, score] = ['caution', 40];
  else if (hints.length && age === null) [level, score] = ['unknown', null];
  else if (answered < e.minProviders) [level, score] = ['unknown', null];
  else [level, score] = ['none', young ? 20 : 0];
  if (level === 'unknown') reasons.push('Not enough sources answered, so ChekueIT cannot say anything about this website yet.');

  return {
    host, level, score, reasons: reasons.slice(0, 6),
    sources: e.intel.map((r) => ({ name: r.provider, status: r.status })),
    domainAgeDays: age, registrar: e.registrar,
    lookalike: lookalike ? { brand: lookalike.brand, officialDomains: lookalike.officialDomains, evidence: lookalike.evidence } : null,
    googleAdvisory: listed.some((r) => r.provider === 'Google Safe Browsing'),
    ...(e.confirmed ? { confirmed: true as const } : {}),
  };
}

const TTL_MINUTES: Record<SiteLevel, number> = { danger: 6 * 60, caution: 12 * 60, none: 24 * 60, unknown: 10 };
const hashHost = (host: string) => crypto.createHash('sha256').update(`site:${host}`).digest('hex');

/** Checks a site's name against the threat sources, or returns the shared recent answer. No AI, no page is opened. */
export async function scanSite(rawHost: string): Promise<SiteScan | null> {
  const host = publicHost(rawHost);
  if (!host) return null;
  const sql = db();
  const key = hashHost(host);
  const { registrable } = splitHost(host);
  const literalIp = /^[\d.]+$/.test(host);
  const names = literalIp ? [] : [...new Set([host.replace(/^www\./, ''), registrable])];
  const [[cached], community, verified, settings] = await Promise.all([
    sql`SELECT result FROM site_scans WHERE host_hash = ${key} AND expires_at > now()`,
    lookupCommunity(sql, names.map((value) => ({ kind: 'domain' as const, value }))),
    loadVerifiedBrands().catch(() => []),
    getSettings(),
  ]);
  const confirmed = community.some((h) => h.status === 'confirmed');
  // A new moderator decision counts at once, whatever was remembered.
  // And one that was taken back must not stay blocked.
  if (cached && !confirmed && !(cached.result as SiteScan).confirmed) return cached.result as SiteScan;

  const now = () => new Date().toISOString();
  if (!confirmed && [...verified, ...KNOWN_BRANDS].some((b) => b.domains.some((d) => host === d || host.endsWith(`.${d}`)))) {
    return { host, level: 'none', score: 0, reasons: [], sources: [], domainAgeDays: null, registrar: null, lookalike: null, googleAdvisory: false, checkedAtIso: now() };
  }
  const lookalike = literalIp ? null : findLookalike(host, verified);
  const target = `https://${host}/`;
  const [rdap, first] = await Promise.all([
    literalIp ? null : lookupRdapDomainAge(host).catch(() => null),
    runThreatIntelligence(target, host, settings.providers_disabled, ['virustotal']),
  ]);
  const age = rdap?.domainAgeDays ?? null;
  // VirusTotal allows few lookups a day, so only sites that already look odd use one.
  const odd = !!lookalike || (age !== null && age < YOUNG_DAYS) || first.some((r) => r.status === 'suspicious' || r.status === 'malicious');
  const intel = odd ? await runThreatIntelligence(target, host, settings.providers_disabled) : first;
  const result: SiteScan = {
    ...judgeSite({ host, confirmed, lookalike, intel, domainAgeDays: age, registrar: rdap?.registrar ?? null, hosted: parse(host, { allowPrivateDomains: true }).isPrivate === true, minProviders: Math.min(settings.intel_min_providers_for_safe, 3) }),
    checkedAtIso: now(),
  };
  await sql`
    INSERT INTO site_scans (host_hash, result, expires_at) VALUES (${key}, ${JSON.stringify(result)}::jsonb, now() + make_interval(mins => ${TTL_MINUTES[result.level]}::int))
    ON CONFLICT (host_hash) DO UPDATE SET result = EXCLUDED.result, checked_at = now(), expires_at = EXCLUDED.expires_at`.catch((e) => console.error('[guard] could not save scan:', e));
  return result;
}
