/**
 * What an open page gives away: who it says it is, what it asks for, and where
 * its links and QR codes lead.
 *
 * Browser Guard reads the page (extensions/browser-guard/src/collect.ts) and runs `judgePage`.
 * Nothing from the page is sent to ChekueIT. The rules come from the server, for
 * accounts with full protection only (GET /api/extension/page-rules).
 * A sign here is at most "be careful": never a block, and never proof.
 */
import { publicHost } from '../shared/browserGuard.ts';
import { KNOWN_BRANDS, splitHost, type KnownBrand } from './identity/lookalike.ts';
import { readLink, URL_SHORTENERS } from './linkSignals.ts';

/* ---------------------------------------------------------------- Rules */

export interface PhraseRule {
  id: string;
  /** Every group needs one of its phrases on the page. Lowercase. */
  groups: string[][];
  /** Only counts when the page also asks for something private. */
  withSecret: boolean;
  text: string;
}
export interface PageRules {
  phrases: PhraseRule[];
  /** Mail, chat and similar websites. Their pages are never read. */
  privateHosts: string[];
  /** Sign-in and payment companies that show other organisations' names on purpose. */
  serviceHosts: string[];
}

export const PAGE_RULES: PageRules = {
  phrases: [
    { id: 'blocked', withSecret: true, groups: [['account has been suspended', 'account will be suspended', 'account has been blocked', 'account will be blocked', 'account has been restricted', 'account will be restricted', 'account will be closed', 'account has been limited', 'account will be deactivated', 'card has been blocked', 'bvn will be blocked']], text: 'It says your account is blocked or about to be, and asks for private details. That is a common way to rush people.' },
    { id: 'fee', withSecret: true, groups: [['processing fee', 'activation fee', 'clearance fee', 'release fee', 'registration fee', 'delivery fee'], ['you have won', 'your prize', 'your winnings', 'claim your grant', 'your grant', 'claim your reward']], text: 'It asks for a fee before you receive a prize or grant. Real prizes and grants do not work that way.' },
    { id: 'profit', withSecret: true, groups: [['double your money', 'double your investment', 'guaranteed profit', 'guaranteed returns', 'guaranteed daily', 'risk-free profit', 'guaranteed roi']], text: 'It promises guaranteed profit. No honest investment can promise that.' },
    { id: 'coins_back', withSecret: false, groups: [['send', 'deposit'], ['get double back', 'receive double', 'get back double', 'we will send back double', '2x back', 'x2 back'], ['btc', 'bitcoin', 'eth', 'usdt', 'crypto']], text: 'It promises to send back more cryptocurrency than you send. That is always a scam pattern.' },
    { id: 'support', withSecret: false, groups: [['your computer has been locked', 'your computer has been blocked', 'your pc is infected', 'your computer is infected', 'windows has been blocked', 'your device is infected', 'access to this pc has been blocked'], ['call now', 'call immediately', 'call support', 'call microsoft', 'call windows', 'toll free', 'toll-free']], text: 'It says your computer is infected and tells you to call. A website cannot see viruses on your computer. Do not call.' },
  ],
  privateHosts: ['mail.google.com', 'messages.google.com', 'chat.google.com', 'voice.google.com', 'outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft', 'mail.yahoo.com', 'mail.proton.me', 'mail.zoho.com', 'mail.aol.com', 'icloud.com', 'web.whatsapp.com', 'web.telegram.org', 'messenger.com', 'discord.com', 'app.slack.com', 'teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft', 'signal.org'],
  serviceHosts: ['okta.com', 'auth0.com', 'onelogin.com', 'microsoftonline.com', 'accounts.google.com', 'pingidentity.com', 'zendesk.com', 'freshdesk.com', 'atlassian.net', 'slack.com', 'zoho.com', 'myworkdayjobs.com', 'myworkday.com', 'greenhouse.io', 'lever.co', 'bamboohr.com', 'workable.com', 'paystack.com', 'paystack.co', 'flutterwave.com', 'stripe.com', 'paddle.com', 'interswitchng.com', 'remita.net', 'monnify.com', 'shopify.com', 'apps.apple.com', 'github.com'],
};

const within = (host: string, list: string[]) => list.some((h) => host === h || host.endsWith(`.${h}`));
export const isPrivatePage = (host: string, rules: PageRules) => within(host, rules.privateHosts) || /^(web|m|e)?mail\d*\./.test(host);

/* ------------------------------------- What the extension reads (collect.ts) */

export type FieldKind = 'password' | 'card' | 'cvv' | 'pin' | 'otp' | 'bvn' | 'nin' | 'ssn' | 'seed';
export interface PageDigest {
  title: string;
  /** The name the page gives its website. */
  siteName: string;
  heading: string;
  article: boolean;
  /** Kinds of private details asked for. Never what was typed. */
  fields: FieldKind[];
  /** Where forms that ask for private details send them. */
  sendsTo: string[];
  links: Array<{ href: string; text: string }>;
  /** Rules whose phrases are on the page. The text itself stays there. */
  phrases: string[];
  /** Pictures that may be QR codes, as grey values. */
  pictures: Array<{ w: number; h: number; grey: string }>;
  /** Pictures that look like QR codes but that the page may not share. */
  unreadPictures: number;
}

/* -------------------------------------------------------------- Judging */

export interface PageFinding {
  code: 'imitation' | 'seed' | 'card_pin' | 'not_encrypted' | 'sends_elsewhere' | 'bvn' | 'scam_link' | `phrase:${string}`;
  /** warning: the page is marked "be careful". note: good to know, honest pages do it too. */
  weight: 'warning' | 'note';
  text: string;
}
export interface PageLink {
  url: string;
  host: string;
  reason: string;
  confirmed: boolean;
}
export interface PageResult {
  level: 'caution' | 'none';
  findings: PageFinding[];
  links: PageLink[];
  /** How many links to other websites were looked at. */
  linksRead: number;
  brand: { name: string; domains: string[] } | null;
}

const NAMES: Record<FieldKind, string> = {
  password: 'a password', card: 'a card number', cvv: 'a card security code', pin: 'a PIN', otp: 'a one-time code', bvn: 'a BVN', nin: 'a NIN', ssn: 'a social security number', seed: 'a wallet recovery phrase',
};
const list = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);

const FILLER = /\b(log ?in|sign ?in|log ?on|sign ?on|sign ?up|register|welcome( back)?( to)?|internet banking|online banking|mobile banking|e-?banking|online|official|web ?site|portal|home ?page|home|secure(d)?|security|account|verify|verification|update|customer|your|my|to|the|page|nigeria|dashboard|app|web)\b/g;
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}&]+/gu, ' ').trim();
const joined = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * The page signs a person shared with Sentry, in our own words. Only known codes and brands
 * are accepted, so a page cannot put text of its own in front of the assistant.
 */
export function signsFromCodes(codes: unknown, brand: unknown, brands: KnownBrand[] = []): string[] {
  if (!Array.isArray(codes)) return [];
  const b = typeof brand === 'string' ? [...brands, ...KNOWN_BRANDS].find((x) => x.name === brand) : undefined;
  const words: Record<string, string> = {
    imitation: b ? `The page calls itself ${b.name} and asks for private details, but its address is not a known ${b.name} website (official: ${b.domains[0]}).` : 'The page calls itself a known organisation and asks for private details, but its address is not a known one of that organisation.',
    seed: 'The page asks for a wallet recovery phrase.',
    card_pin: 'The page asks for a card number together with a PIN.',
    not_encrypted: 'The page asks for private details over a connection that is not encrypted.',
    sends_elsewhere: 'What is entered on the page goes to another website. Some honest websites do this too.',
    bvn: 'The page asks for a BVN together with other private details.',
    scam_link: 'The page leads to a website that ChekueIT moderators confirmed as a scam.',
  };
  for (const p of PAGE_RULES.phrases) words[`phrase:${p.id}`] = p.text;
  return [...new Set(codes.slice(0, 20))].flatMap((c) => (typeof c === 'string' && Object.hasOwn(words, c) ? [words[c]!] : []));
}

/** The organisation a page names as itself: a whole part of its title or its site name, not a mention. */
export function claimedBrand(d: Pick<PageDigest, 'title' | 'siteName' | 'heading'>, host: string, brands: KnownBrand[]): KnownBrand | null {
  const parts = [d.siteName, d.heading, ...d.title.split(/\s[-–—|:·•»]\s|\|/)].map(plain).filter((p) => p && p.length <= 60);
  const local = /\.ng$/.test(host) || /\bnigeria\b/i.test(`${d.title} ${d.siteName} ${d.heading}`);
  for (const part of parts) {
    const bare = new Set([joined(part), joined(part.replace(FILLER, ' '))].filter((x) => x.length >= 3));
    for (const b of brands) {
      // Names shared by unrelated organisations count only where the listed one works.
      if (b.generic && (b.category === 'global' || !local)) continue;
      const names = [joined(plain(b.name)), ...b.tokens.map(joined)].filter((n) => n.length >= 3);
      if (names.some((n) => bare.has(n))) return b;
    }
  }
  return null;
}

/** A link whose text is an address of another website. */
export function shownElsewhere(text: string, href: string, host: string): string | null {
  const t = text.trim();
  if (/\s/.test(t) || !/^(https?:\/\/|www\.)|\.(com|org|net|ng|co\.uk)(\/|$)/i.test(t)) return null;
  const shown = publicHost(t);
  if (!shown || splitHost(shown).registrable === splitHost(host).registrable) return null;
  // Counting and shortening services are how honest websites do this.
  if (URL_SHORTENERS.has(host.replace(/^www\./, '')) || decodeURIComponent(href.replace(/%(?![0-9a-f]{2})/gi, '%25')).toLowerCase().includes(shown.replace(/^www\./, ''))) return null;
  return shown;
}

export function judgePage(d: PageDigest, url: string, rules: PageRules, extra: KnownBrand[], confirmed: (url: string) => boolean): PageResult {
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  const own = splitHost(host).registrable;
  const brands = [...extra, ...KNOWN_BRANDS];
  const official = brands.some((b) => b.domains.some((x) => host === x || host.endsWith(`.${x}`)));
  const service = within(host, rules.serviceHosts);
  const findings: PageFinding[] = [];
  const add = (code: PageFinding['code'], weight: PageFinding['weight'], text: string) => findings.push({ code, weight, text });
  const asks = new Set(d.fields);
  const secret = d.fields.length > 0;
  let brand: PageResult['brand'] = null;

  if (!official && !service && secret) {
    const b = claimedBrand(d, host, brands);
    if (b) {
      brand = { name: b.name, domains: b.domains };
      add('imitation', b.category === 'education' ? 'note' : 'warning', `This page calls itself ${b.name} and asks for ${list(d.fields.map((f) => NAMES[f]))}, but ${host} is not a known ${b.name} website. This is a suspicion, not proof.`);
    }
  }
  if (!official) {
    if (asks.has('seed')) add('seed', 'warning', 'It asks for a wallet recovery phrase. Anyone who has it can take everything in the wallet, and no real company asks for it.');
    if (asks.has('pin') && (asks.has('card') || asks.has('cvv')) && !service) add('card_pin', 'warning', 'It asks for a card number together with a PIN. Shops never need your card PIN.');
    if (asks.has('bvn') && ['password', 'pin', 'otp', 'card'].some((x) => asks.has(x as FieldKind))) add('bvn', 'note', 'It asks for a BVN together with other private details. Make sure you know who runs this website.');
    if (!d.article) for (const p of rules.phrases) if (d.phrases.includes(p.id) && (secret || !p.withSecret)) add(`phrase:${p.id}`, 'warning', p.text);
    const elsewhere = d.sendsTo.map((x) => new URL(x)).find((x) => splitHost(x.hostname).registrable !== own);
    if (elsewhere) {
      const bad = confirmed(elsewhere.href);
      add('sends_elsewhere', bad ? 'warning' : 'note', bad ? `What you enter goes to ${elsewhere.hostname}, which ChekueIT moderators confirmed as a scam.` : `What you enter goes to another website, ${elsewhere.hostname}. Some honest websites do this too.`);
    }
  }
  if (u.protocol === 'http:' && secret) add('not_encrypted', 'warning', `It asks for ${list(d.fields.map((f) => NAMES[f]))} over a connection that is not encrypted, so others on the network could read it.`);

  const links: PageLink[] = [];
  const seen = new Set<string>();
  for (const l of d.links) {
    const h = publicHost(l.href);
    if (!h || splitHost(h).registrable === own) continue;
    const sure = confirmed(l.href);
    let reason = sure ? 'ChekueIT moderators confirmed reports about this address as a scam.' : '';
    if (!reason) {
      const r = readLink(l.href, extra);
      const shown = shownElsewhere(l.text, l.href, h);
      if (r.ok && r.signals[0]?.weight === 'warning') reason = r.signals[0].text;
      else if (shown) reason = `The link says ${shown}, but opens ${h}.`;
    }
    if (!reason || seen.has(`${h}${reason}`)) continue;
    seen.add(`${h}${reason}`);
    links.push({ url: l.href, host: h, reason, confirmed: sure });
  }
  links.sort((a, b) => Number(b.confirmed) - Number(a.confirmed));
  if (links[0]?.confirmed) add('scam_link', 'warning', `It links to ${links[0].host}, which ChekueIT moderators confirmed as a scam.`);
  findings.sort((a, b) => Number(b.weight === 'warning') - Number(a.weight === 'warning'));
  return { level: findings[0]?.weight === 'warning' ? 'caution' : 'none', findings, links: links.slice(0, 20), linksRead: d.links.length, brand };
}
