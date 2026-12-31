/**
 * What the text of a link gives away, without opening it or asking anyone.
 *
 * The rules are shared: the link check (urlAnalyzer.ts) scores them together with
 * threat sources, and Browser Guard shows them on the device while someone types.
 * Signs here are never proof, and no signs is not good news.
 */
import { domainToUnicode } from 'node:url';
import { publicHost } from '../shared/browserGuard.ts';
import { findLookalike, splitHost, type KnownBrand, type LookalikeMatch } from './identity/lookalike.ts';

export const URL_SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'ow.ly',
  'is.gd',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'goo.gl',
  'tiny.cc',
  'buff.ly',
  'rebrand.ly',
  'lnkd.in',
  's.id',
]);

export const SUSPICIOUS_TLDS = new Set([
  'zip',
  'mov',
  'top',
  'xyz',
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
  'click',
  'loan',
  'work',
  'support',
  'cam',
  'buzz',
  'rest',
]);

export const SENSITIVE_QUERY_KEYS = ['token', 'session', 'redirect', 'next', 'returnurl', 'wallet', 'seed', 'auth', 'pass', 'otp'];

const CONFUSABLE_SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Armenian}/u];

/**
 * True when any single hostname label mixes Latin with Cyrillic/Greek/Armenian
 * letters (classic homograph spoofing, e.g. "pаypal" with a Cyrillic "а"), or
 * when a label is written entirely in a non-Latin confusable script.
 * Operates on the Unicode form, so punycode input is decoded first.
 */
export function hasMixedUnicodeScripts(host: string): boolean {
  const unicodeHost = host.includes('xn--') ? domainToUnicode(host) || host : host;
  if (!/[^\x00-\x7F]/.test(unicodeHost)) return false;
  return unicodeHost.split('.').some((label) => {
    const scripts = CONFUSABLE_SCRIPTS.filter((re) => re.test(label)).length;
    const latin = CONFUSABLE_SCRIPTS[0].test(label);
    return scripts > 1 || (scripts === 1 && !latin);
  });
}

const SECOND_LEVEL_SUFFIX_LABELS = new Set([
  'co', 'com', 'gov', 'edu', 'org', 'net', 'ac', 'sch', 'mil', 'ltd', 'plc', 'nom', 'name', 'mobi', 'info', 'or', 'ne', 'go',
]);

/**
 * Number of labels left of the registrable domain. Accounts for two-part
 * country suffixes (gov.ng, com.ng, co.uk, com.au ...) so "portal.nimc.gov.ng"
 * counts as one subdomain, not two. Not a full Public Suffix List, but covers
 * the ccTLD second-level pattern that caused false positives.
 */
export function countSubdomainLevels(labels: string[]): number {
  if (labels.length < 2) return 0;
  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];
  const suffixLength = tld.length === 2 && SECOND_LEVEL_SUFFIX_LABELS.has(sld) ? 2 : 1;
  return Math.max(0, labels.length - suffixLength - 1);
}


/* ------------------------------------------------- Reading a pasted link */

export type LinkSignalCode =
  | 'imitation' | 'mixed_scripts' | 'international' | 'ip_address' | 'hidden_host' | 'shortener' | 'sends_on'
  | 'private_details' | 'many_subdomains' | 'often_abused' | 'odd_port' | 'not_encrypted';
export interface LinkSignal {
  code: LinkSignalCode;
  text: string;
  /** warning: worth stopping for. note: good to know, common on honest links too. */
  weight: 'warning' | 'note';
}
export type LinkReading =
  | { ok: true; /** Cleaned text, sent for the full check. */ text: string; url: string; host: string; /** The name as people read it. */ shownHost: string; signals: LinkSignal[]; lookalike: LookalikeMatch | null }
  | { ok: false; reason: 'empty' | 'not_a_link' | 'private' | 'not_web' | 'too_long'; message: string };

export const MAX_LINK = 2048;
const no = (reason: Extract<LinkReading, { ok: false }>['reason'], message: string): LinkReading => ({ ok: false, reason, message });

/** Undoes the ways links get wrapped or defanged when copied: <https://…>, "…", hxxps://, example[.]com. */
function cleanLink(raw: string): string {
  return raw
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g, '')
    .trim()
    .replace(/^[<("'“‘]+|[>)"'”’]+$/g, (m, at: number, all: string) => (at > 0 && m === ')' && all.includes('(') ? m : ''))
    .replace(/^hxxp(s?):\/\//i, 'http$1://')
    .replace(/\[\.\]|\(\.\)/g, '.');
}

/** A web address hidden in the link's own parameters, on another website. */
function sendsOnTo(u: URL): string | null {
  const own = splitHost(u.hostname).registrable;
  for (const [, v] of u.searchParams) {
    if (!/^(https?:)?\/\//i.test(v)) continue;
    const to = publicHost(v.startsWith('//') ? `https:${v}` : v);
    if (to && splitHost(to).registrable !== own) return to;
  }
  return null;
}

/** Reads one link. Pure, so it can run on every keystroke. */
export function readLink(raw: string, brands: KnownBrand[] = []): LinkReading {
  const text = cleanLink(raw);
  if (!text) return no('empty', 'Paste or type a link.');
  if (text.length > MAX_LINK) return no('too_long', 'This link is too long to check here.');
  if (/\s/.test(text)) return no('not_a_link', 'This is not a link. Enter an address such as example.com.');
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d+(?:[/?#]|$))/i.exec(text)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') return no('not_web', 'Only web links (http and https) can be checked here.');
  let u: URL;
  try {
    u = new URL(scheme ? text : `https://${text}`);
  } catch {
    return no('not_a_link', 'This is not a valid link. Check it for typing mistakes.');
  }
  const host = publicHost(u.href);
  if (!host) return u.hostname.includes('.') || u.hostname === 'localhost' || u.hostname.startsWith('[') ? no('private', 'This address is not a public website, so ChekueIT cannot check it.') : no('not_a_link', 'This is not a link. Enter an address such as example.com.');

  const signals: LinkSignal[] = [];
  const add = (code: LinkSignalCode, weight: LinkSignal['weight'], t: string) => signals.push({ code, weight, text: t });
  const shownHost = host.includes('xn--') ? domainToUnicode(host) || host : host;
  const lookalike = findLookalike(host, brands);
  const ip = /^[\d.]+$/.test(host);
  if (lookalike) add('imitation', 'warning', lookalike.evidence);
  if (hasMixedUnicodeScripts(host)) add('mixed_scripts', 'warning', `The name uses letters from another alphabet that can pass for ordinary ones. Its real address is ${host}.`);
  else if (shownHost !== host) add('international', 'note', `The name uses international letters. Its technical address is ${host}.`);
  if (u.username || u.password) add('hidden_host', 'warning', `The part before the "@" is a disguise. This link opens ${shownHost}.`);
  if (ip) add('ip_address', 'warning', 'The link uses a number instead of a name. Real organisations rarely do.');
  if (URL_SHORTENERS.has(host.replace(/^www\./, ''))) add('shortener', 'note', 'This is a shortened link, so the real destination is hidden. The full check follows it.');
  const next = sendsOnTo(u);
  if (next) add('sends_on', 'note', `The link can send you on to another website, ${next}.`);
  if (!ip && countSubdomainLevels(host.split('.')) >= 3) add('many_subdomains', 'note', `The name has many parts. The website that owns it is ${splitHost(host).registrable}.`);
  const ending = host.split('.').pop()!;
  if (SUSPICIOUS_TLDS.has(ending)) add('often_abused', 'note', `Addresses ending in .${ending} are often used for short-lived scam sites, and by honest ones too.`);
  if (u.port && !['80', '443'].includes(u.port)) add('odd_port', 'note', `The link uses an unusual port, ${u.port}.`);
  if (scheme === 'http') add('not_encrypted', 'note', 'The link does not use an encrypted connection.');
  const keys = [...new Set([...u.searchParams.keys()].filter((k) => SENSITIVE_QUERY_KEYS.some((s) => k.toLowerCase().includes(s))))].slice(0, 4);
  if (keys.length) add('private_details', 'note', `The link may carry private details (${keys.map((k) => k.slice(0, 30)).join(', ')}). Checking it sends the whole link to ChekueIT.`);
  signals.sort((a, b) => Number(b.weight === 'warning') - Number(a.weight === 'warning'));
  return { ok: true, text, url: u.href, host, shownHost, signals, lookalike };
}
