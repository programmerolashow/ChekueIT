/**
 * Lookalike / brand-impersonation detection for hostnames.
 *
 * Shared by the link checker, the QR scanner and the identity checker.
 * Pure and deterministic: no network. A match is EVIDENCE that a host
 * imitates a known brand, never proof that the site is fraudulent, and a
 * host on the brand's own official domain is never flagged.
 */
import { domainToUnicode } from 'node:url';
import { getPublicSuffix } from 'tldts';

export interface KnownBrand {
  name: string;
  /** Tokens people would type or imitate (lowercase ASCII). */
  tokens: string[];
  /** Official registrable domains. Subdomains of these are the brand's own. */
  domains: string[];
  category: 'bank' | 'fintech' | 'government' | 'education' | 'telecom' | 'global';
  /** The name is an ordinary word or shared by unrelated organisations, so the name alone is not evidence. */
  generic?: boolean;
  /** Owns its name under many country endings (airtel.in, airtel.co.ke). */
  manyCountries?: boolean;
  /** Set for organisations a ChekueIT administrator verified. */
  verified?: boolean;
  verifiedAt?: string | null;
}

/**
 * Curated list of public, official domains. Only well-known public domains are
 * listed; ChekueIT-verified organisations' own domains are added at runtime.
 */
export const KNOWN_BRANDS: KnownBrand[] = [
  { name: 'GTBank', tokens: ['gtbank', 'gtco'], domains: ['gtbank.com', 'gtcoplc.com'], category: 'bank' },
  { name: 'Access Bank', tokens: ['accessbank'], domains: ['accessbankplc.com'], category: 'bank', generic: true },
  { name: 'Zenith Bank', tokens: ['zenithbank'], domains: ['zenithbank.com'], category: 'bank' },
  { name: 'First Bank', tokens: ['firstbank', 'firstbanknigeria'], domains: ['firstbanknigeria.com'], category: 'bank', generic: true },
  { name: 'UBA', tokens: ['ubagroup'], domains: ['ubagroup.com'], category: 'bank' },
  { name: 'Fidelity Bank', tokens: ['fidelitybank'], domains: ['fidelitybank.ng'], category: 'bank', generic: true },
  { name: 'Stanbic IBTC', tokens: ['stanbicibtc', 'stanbic'], domains: ['stanbicibtc.com'], category: 'bank' },
  { name: 'Sterling Bank', tokens: ['sterlingbank'], domains: ['sterling.ng'], category: 'bank', generic: true },
  { name: 'Union Bank', tokens: ['unionbank', 'unionbankng'], domains: ['unionbankng.com'], category: 'bank', generic: true },
  { name: 'Wema Bank', tokens: ['wemabank', 'alat'], domains: ['wemabank.com', 'alat.ng'], category: 'bank' },
  { name: 'FCMB', tokens: ['fcmb'], domains: ['fcmb.com'], category: 'bank' },
  { name: 'Ecobank', tokens: ['ecobank'], domains: ['ecobank.com'], category: 'bank', manyCountries: true },
  { name: 'Polaris Bank', tokens: ['polarisbank'], domains: ['polarisbanklimited.com'], category: 'bank' },
  { name: 'Keystone Bank', tokens: ['keystonebank'], domains: ['keystonebankng.com'], category: 'bank', generic: true },
  { name: 'Kuda', tokens: ['kudabank', 'kuda'], domains: ['kuda.com', 'kudabank.com'], category: 'fintech' },
  { name: 'OPay', tokens: ['opay', 'opayweb'], domains: ['opayweb.com'], category: 'fintech' },
  { name: 'PalmPay', tokens: ['palmpay'], domains: ['palmpay.com'], category: 'fintech' },
  { name: 'Moniepoint', tokens: ['moniepoint'], domains: ['moniepoint.com'], category: 'fintech' },
  { name: 'Paystack', tokens: ['paystack'], domains: ['paystack.com', 'paystack.co'], category: 'fintech' },
  { name: 'Flutterwave', tokens: ['flutterwave'], domains: ['flutterwave.com'], category: 'fintech' },
  { name: 'Remita', tokens: ['remita'], domains: ['remita.net'], category: 'fintech' },
  { name: 'Central Bank of Nigeria', tokens: ['cbn'], domains: ['cbn.gov.ng'], category: 'government' },
  { name: 'JAMB', tokens: ['jamb'], domains: ['jamb.gov.ng'], category: 'government' },
  { name: 'NIMC', tokens: ['nimc'], domains: ['nimc.gov.ng'], category: 'government' },
  { name: 'FIRS', tokens: ['firs'], domains: ['firs.gov.ng'], category: 'government' },
  { name: 'EFCC', tokens: ['efcc'], domains: ['efcc.gov.ng'], category: 'government' },
  { name: 'FRSC', tokens: ['frsc'], domains: ['frsc.gov.ng'], category: 'government' },
  { name: 'Nigeria Immigration Service', tokens: ['immigration'], domains: ['immigration.gov.ng'], category: 'government', generic: true },
  { name: 'NECO', tokens: ['neco'], domains: ['neco.gov.ng'], category: 'education' },
  { name: 'WAEC Nigeria', tokens: ['waec', 'waecnigeria'], domains: ['waecnigeria.org'], category: 'education' },
  { name: 'University of Ilorin', tokens: ['unilorin'], domains: ['unilorin.edu.ng'], category: 'education' },
  { name: 'Kwara State University', tokens: ['kwasu'], domains: ['kwasu.edu.ng'], category: 'education' },
  { name: 'University of Lagos', tokens: ['unilag'], domains: ['unilag.edu.ng'], category: 'education' },
  { name: 'MTN', tokens: ['mtn', 'mtnonline'], domains: ['mtn.ng', 'mtnonline.com', 'mtn.com'], category: 'telecom', manyCountries: true },
  { name: 'Airtel', tokens: ['airtel'], domains: ['airtel.com.ng', 'airtel.com', 'airtel.in', 'airtel.africa'], category: 'telecom', manyCountries: true },
  { name: 'PayPal', tokens: ['paypal'], domains: ['paypal.com', 'paypal.me'], category: 'global' },
  { name: 'Google', tokens: ['google', 'gmail'], domains: ['google.com', 'google.com.ng', 'gmail.com', 'youtube.com'], category: 'global' },
  { name: 'Apple', tokens: ['apple', 'icloud'], domains: ['apple.com', 'icloud.com'], category: 'global' },
  { name: 'Microsoft', tokens: ['microsoft', 'office365', 'outlook'], domains: ['microsoft.com', 'office.com', 'outlook.com', 'live.com'], category: 'global' },
  { name: 'Meta / Facebook', tokens: ['facebook'], domains: ['facebook.com', 'fb.com', 'meta.com'], category: 'global' },
  { name: 'Instagram', tokens: ['instagram'], domains: ['instagram.com'], category: 'global' },
  { name: 'WhatsApp', tokens: ['whatsapp'], domains: ['whatsapp.com', 'whatsapp.net', 'wa.me'], category: 'global' },
  { name: 'Amazon', tokens: ['amazon'], domains: ['amazon.com', 'amazon.co.uk'], category: 'global' },
  { name: 'Netflix', tokens: ['netflix'], domains: ['netflix.com'], category: 'global' },
  { name: 'LinkedIn', tokens: ['linkedin'], domains: ['linkedin.com', 'lnkd.in'], category: 'global' },
  { name: 'Binance', tokens: ['binance'], domains: ['binance.com'], category: 'global' },
  // Other countries. Each address answered on 28 December 2026, or is the organisation's published one.
  { name: 'HSBC', tokens: ['hsbc'], domains: ['hsbc.com', 'hsbc.co.uk'], category: 'global' },
  { name: 'Barclays', tokens: ['barclays'], domains: ['barclays.com', 'barclays.co.uk', 'home.barclays'], category: 'global' },
  { name: 'Lloyds Bank', tokens: ['lloydsbank'], domains: ['lloydsbank.com'], category: 'global' },
  { name: 'NatWest', tokens: ['natwest'], domains: ['natwest.com'], category: 'global' },
  { name: 'Santander', tokens: ['santander'], domains: ['santander.com', 'santander.co.uk'], category: 'global' },
  { name: 'Monzo', tokens: ['monzo'], domains: ['monzo.com'], category: 'global' },
  { name: 'Revolut', tokens: ['revolut'], domains: ['revolut.com'], category: 'global' },
  { name: 'Wise', tokens: ['wise', 'transferwise'], domains: ['wise.com'], category: 'global', generic: true },
  { name: 'Chase', tokens: ['chase', 'chasebank'], domains: ['chase.com'], category: 'global', generic: true },
  { name: 'Bank of America', tokens: ['bankofamerica'], domains: ['bankofamerica.com'], category: 'global' },
  { name: 'Wells Fargo', tokens: ['wellsfargo'], domains: ['wellsfargo.com'], category: 'global' },
  { name: 'Citi', tokens: ['citibank'], domains: ['citi.com', 'citibank.com'], category: 'global' },
  { name: 'Capital One', tokens: ['capitalone'], domains: ['capitalone.com'], category: 'global' },
  { name: 'Cash App', tokens: ['cashapp'], domains: ['cash.app'], category: 'global' },
  { name: 'Venmo', tokens: ['venmo'], domains: ['venmo.com'], category: 'global' },
  { name: 'Zelle', tokens: ['zelle', 'zellepay'], domains: ['zellepay.com'], category: 'global' },
  { name: 'Royal Mail', tokens: ['royalmail'], domains: ['royalmail.com'], category: 'global' },
  { name: 'USPS', tokens: ['usps'], domains: ['usps.com'], category: 'global' },
  { name: 'UPS', tokens: ['ups'], domains: ['ups.com'], category: 'global', generic: true },
  { name: 'FedEx', tokens: ['fedex'], domains: ['fedex.com'], category: 'global' },
  { name: 'DHL', tokens: ['dhl'], domains: ['dhl.com', 'dhl.de'], category: 'global' },
  { name: 'DPD', tokens: ['dpd'], domains: ['dpd.com', 'dpd.co.uk'], category: 'global' },
  { name: 'Evri', tokens: ['evri'], domains: ['evri.com'], category: 'global' },
  { name: 'IRS', tokens: ['irs'], domains: ['irs.gov'], category: 'global', generic: true },
  { name: 'HM Revenue & Customs', tokens: ['hmrc'], domains: ['tax.service.gov.uk', 'hmrc.gov.uk'], category: 'global' },
  { name: 'Social Security Administration', tokens: ['ssa'], domains: ['ssa.gov'], category: 'global', generic: true },
  { name: 'Royal Bank of Canada', tokens: ['rbcroyalbank'], domains: ['rbcroyalbank.com'], category: 'global' },
  { name: 'Interac', tokens: ['interac'], domains: ['interac.ca'], category: 'global' },
  { name: 'Canada Post', tokens: ['canadapost'], domains: ['canadapost-postescanada.ca', 'canadapost.ca'], category: 'global' },
  { name: 'CommBank', tokens: ['commbank'], domains: ['commbank.com.au'], category: 'global' },
  { name: 'Australia Post', tokens: ['auspost'], domains: ['auspost.com.au'], category: 'global' },
  { name: 'Australian Taxation Office', tokens: ['ato'], domains: ['ato.gov.au'], category: 'global', generic: true },
  { name: 'myGov Australia', tokens: ['mygov'], domains: ['my.gov.au'], category: 'global', generic: true },
  { name: 'State Bank of India', tokens: ['sbi', 'onlinesbi'], domains: ['sbi.co.in', 'onlinesbi.sbi', 'sbi.bank.in'], category: 'global' },
  { name: 'HDFC Bank', tokens: ['hdfcbank', 'hdfc'], domains: ['hdfcbank.com', 'hdfc.bank.in'], category: 'global' },
  { name: 'ICICI Bank', tokens: ['icicibank', 'icici'], domains: ['icicibank.com', 'icici.bank.in'], category: 'global' },
  { name: 'Paytm', tokens: ['paytm'], domains: ['paytm.com'], category: 'global' },
  { name: 'PhonePe', tokens: ['phonepe'], domains: ['phonepe.com'], category: 'global' },
  { name: 'Safaricom', tokens: ['safaricom', 'mpesa'], domains: ['safaricom.co.ke'], category: 'global' },
  { name: 'KCB', tokens: ['kcbgroup'], domains: ['kcbgroup.com'], category: 'global' },
  { name: 'GCB Bank', tokens: ['gcbbank'], domains: ['gcbbank.com.gh'], category: 'global' },
  { name: 'Standard Bank', tokens: ['standardbank'], domains: ['standardbank.co.za', 'standardbank.com'], category: 'global', generic: true },
  { name: 'FNB South Africa', tokens: ['fnb'], domains: ['fnb.co.za'], category: 'global', generic: true },
  { name: 'Capitec', tokens: ['capitec', 'capitecbank'], domains: ['capitecbank.co.za'], category: 'global' },
  { name: 'SARS', tokens: ['sars'], domains: ['sars.gov.za'], category: 'global', generic: true },
  { name: 'Absa', tokens: ['absa'], domains: ['absa.africa', 'absa.co.za'], category: 'global' },
  { name: 'Emirates NBD', tokens: ['emiratesnbd'], domains: ['emiratesnbd.com'], category: 'global' },
  { name: 'Emirates Post', tokens: ['emiratespost'], domains: ['emiratespost.ae'], category: 'global' },
  { name: 'Al Rajhi Bank', tokens: ['alrajhibank', 'alrajhi'], domains: ['alrajhibank.com.sa'], category: 'global' },
  { name: 'Sparkasse', tokens: ['sparkasse'], domains: ['sparkasse.de'], category: 'global', generic: true },
  { name: 'Deutsche Bank', tokens: ['deutschebank'], domains: ['deutsche-bank.de', 'db.com'], category: 'global' },
  { name: 'BNP Paribas', tokens: ['bnpparibas'], domains: ['bnpparibas.com'], category: 'global' },
  { name: 'La Poste', tokens: ['laposte'], domains: ['laposte.fr', 'laposte.net'], category: 'global' },
  { name: 'French tax office', tokens: ['impots'], domains: ['impots.gouv.fr'], category: 'global' },
  { name: 'Coinbase', tokens: ['coinbase'], domains: ['coinbase.com'], category: 'global' },
  { name: 'eBay', tokens: ['ebay'], domains: ['ebay.com', 'ebay.co.uk'], category: 'global' },
  { name: 'Telegram', tokens: ['telegram'], domains: ['telegram.org', 't.me'], category: 'global' },
  { name: 'TikTok', tokens: ['tiktok'], domains: ['tiktok.com'], category: 'global' },
];

/** Words scammers bolt onto a brand name ("gtbank-verify", "opay-bonus"). */
const LURE_WORDS = [
  'login', 'signin', 'verify', 'verification', 'secure', 'security', 'support', 'help', 'update', 'account', 'bonus',
  'promo', 'reward', 'rewards', 'gift', 'giveaway', 'grant', 'refund', 'claim', 'kyc', 'bvn', 'nin', 'portal', 'online',
  'wallet', 'pay', 'payment', 'auth', 'unlock', 'recovery', 'service', 'services', 'care', 'customer', 'ng', 'nigeria',
  'official', 'app', 'web', 'mobile', 'alert', 'win', 'free', 'loan', 'cash', 'transfer', 'confirm', 'validate', 'center',
];

/** Extra words that almost only appear next to a brand on impostor sites. Enough for generic and three-letter names. */
const STRONG_LURES = [
  'login', 'signin', 'verify', 'verification', 'secure', 'kyc', 'refund', 'refunds', 'rebate', 'unlock', 'claim', 'bonus', 'reward', 'rewards', 'giveaway', 'suspended',
  'delivery', 'redelivery', 'fee', 'fees', 'customs', 'parcel', 'tracking', 'otp', 'confirm', 'validate', 'recovery', 'win', 'airdrop', 'promo',
];

/** Real organisations whose names are one letter away from a listed one. */
const REAL_NAMES = new Set(['revolt', 'citybank', 'netwest', 'coinbases', 'monza']);

const GOV_EDU_SUFFIX = /^(?:(?:gov|govt|go|gob|gouv|gub|edu|ac|mil|sch)\.|(?:gov|edu|mil)$)/;

/** Confusable characters folded to their Latin lookalike (TR39 subset + common digit swaps). */
const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y',
  'х': 'x', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w', 'һ': 'h', 'ӏ': 'l', 'ь': 'b',
  // Greek
  'α': 'a', 'β': 'b', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x',
  'ω': 'w', 'μ': 'u',
  // Latin lookalikes
  'ɡ': 'g', 'ı': 'i', 'ł': 'l', 'ɑ': 'a', 'ß': 'b', 'ø': 'o',
  // Digits
  '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g',
};

/** Visual skeleton: lowercase, accents removed, confusables folded, rn→m, vv→w, i→l, separators removed. */
export function skeleton(s: string): string {
  const folded = Array.from(s.normalize('NFKC').toLowerCase())
    .map((ch) => CONFUSABLES[ch] ?? ch)
    .join('')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '');
  return folded.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/i/g, 'l').replace(/[^a-z0-9]/g, '');
}

/** Optimal-string-alignment (Damerau–Levenshtein) distance, bounded for speed. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

/**
 * Splits a hostname into subdomain labels, the registrable label and its public
 * suffix, by the public suffix list. Sites on a shared host count as separate
 * owners: me.github.io belongs to "me", not to GitHub.
 */
export function splitHost(host: string): { sub: string[]; label: string; suffix: string; registrable: string } {
  const h = host.toLowerCase().replace(/\.$/, '');
  const labels = h.split('.').filter(Boolean);
  if (labels.length < 2) return { sub: [], label: labels[0] ?? '', suffix: '', registrable: labels[0] ?? '' };
  let suffix = getPublicSuffix(h, { allowPrivateDomains: true, validateHostname: false });
  if (!suffix || suffix === h) suffix = getPublicSuffix(h, { validateHostname: false });
  if (!suffix || suffix === h) suffix = labels[labels.length - 1];
  const n = suffix.split('.').length;
  const label = labels[labels.length - n - 1];
  return { sub: labels.slice(0, labels.length - n - 1), label, suffix, registrable: `${label}.${suffix}` };
}

export type LookalikeKind = 'homoglyph' | 'typosquat' | 'combosquat' | 'brand_in_subdomain' | 'wrong_suffix';

export interface LookalikeMatch {
  brand: string;
  officialDomains: string[];
  kind: LookalikeKind;
  /** The host's registrable domain that imitates the brand. */
  host: string;
  /** Plain-English explanation. */
  evidence: string;
  /** high: strong imitation (homoglyph, typo, brand in subdomain); medium: brand plus lure words. */
  strength: 'high' | 'medium';
}

/** Whole sentences, so each one can be translated. */
const KIND_TEXT: Record<LookalikeKind, (host: string, brand: string, official: string) => string> = {
  homoglyph: (host, brand, official) => `"${host}" uses look-alike characters to spell ${brand} (official: ${official}).`,
  typosquat: (host, brand, official) => `"${host}" is a near-misspelling of ${brand} (official: ${official}).`,
  combosquat: (host, brand, official) => `"${host}" combines the brand name with extra words, imitating ${brand} (official: ${official}).`,
  brand_in_subdomain: (host, brand, official) => `"${host}" puts the brand name in front of an unrelated domain, imitating ${brand} (official: ${official}).`,
  wrong_suffix: (host, brand, official) => `"${host}" uses the brand name on a different domain ending than ${brand} (official: ${official}).`,
};

function isOfficial(registrable: string, host: string, brand: KnownBrand): boolean {
  return brand.domains.some((d) => registrable === d || host === d || host.endsWith(`.${d}`));
}

/**
 * Returns the strongest brand imitation found in `hostname`, or null.
 * `extraBrands` lets callers add ChekueIT-verified organisations' domains.
 */
export function findLookalike(hostname: string, extraBrands: KnownBrand[] = []): LookalikeMatch | null {
  if (!hostname) return null;
  let host = hostname.toLowerCase().replace(/\.$/, '');
  if (host.includes('xn--')) host = domainToUnicode(host) || host;
  if (/^[\d.]+$/.test(host) || host.includes(':')) return null; // IP literals are flagged elsewhere
  const { sub, label, registrable } = splitHost(host);
  if (!label) return null;

  const brands = [...extraBrands, ...KNOWN_BRANDS];
  // The brand's own domains are never lookalikes.
  if (brands.some((b) => isOfficial(registrable, host, b))) return null;

  const asciiLabel = label.normalize('NFKC');
  const labelSkel = skeleton(asciiLabel);
  if (REAL_NAMES.has(asciiLabel)) return null;
  const parts = asciiLabel.split('-').filter(Boolean);
  const local = /\.ng$|^ng$/.test(splitHost(host).suffix) || /nigeria|(^|-)ng(-|$)/.test(asciiLabel);
  const officialLabels = (b: KnownBrand) => b.domains.map((d) => splitHost(d).label);
  let best: LookalikeMatch | null = null;
  const consider = (m: LookalikeMatch) => {
    if (!best || (best.strength === 'medium' && m.strength === 'high')) best = m;
  };
  const make = (b: KnownBrand, kind: LookalikeKind, strength: 'high' | 'medium'): LookalikeMatch => ({
    brand: b.name,
    officialDomains: b.domains,
    kind,
    host: registrable,
    strength,
    evidence: KIND_TEXT[kind](registrable, b.name, b.domains.join(', ')),
  });

  for (const b of brands) {
    // "unionbank.com" is a real bank in another country: a shared name counts only inside Nigeria.
    const nameAlone = !b.generic || (b.category !== 'global' && local);
    const lures = b.generic && !nameAlone ? STRONG_LURES : [...LURE_WORDS, ...STRONG_LURES];
    const candidates = Array.from(new Set([...b.tokens, ...officialLabels(b)]));
    for (const token of candidates) {
      const tokSkel = skeleton(token);
      // 1. Same label on another ending: gtbank.ng, opayweb.net.
      // Not for global brands (they own many country endings), short tokens, or
      // other countries' government/education suffixes (immigration.gov.uk).
      if (asciiLabel === token && officialLabels(b).includes(token)) {
        if (b.category !== 'global' && nameAlone && !b.manyCountries && token.length >= 4 && !GOV_EDU_SUFFIX.test(splitHost(host).suffix)) {
          consider(make(b, 'wrong_suffix', 'medium'));
        }
        continue;
      }
      if (asciiLabel === token) continue; // a bare common token on another domain (e.g. "apple.ng") is handled above only for official labels
      // 2. Homoglyph: different characters, same visual skeleton.
      if (tokSkel.length >= 4 && labelSkel === tokSkel) {
        // Only a hyphen apart ("first-bank") is the same shared name, not a disguise.
        if (nameAlone || asciiLabel.replace(/-/g, '') !== token) consider(make(b, 'homoglyph', 'high'));
        continue;
      }
      // 3. Typosquat: one or two edits away (longer names only, to avoid noise).
      if (token.length >= 6 && nameAlone) {
        const dist = editDistance(labelSkel, tokSkel, 2);
        if (dist === 1 || (dist === 2 && token.length >= 9)) {
          consider(make(b, 'typosquat', 'high'));
          continue;
        }
      }
      // 4. Combosquat: brand plus lure words ("gtbank-verify", "opaybonus").
      if (token.length >= 3) {
        const words = token.length === 3 ? STRONG_LURES : lures;
        const hyphenHit = parts.length > 1 && parts.some((p) => (token.length === 3 ? p === token : skeleton(p) === tokSkel)) && parts.some((p) => words.includes(p));
        const joinedHit =
          token.length >= 4 &&
          labelSkel !== tokSkel &&
          labelSkel.includes(tokSkel) &&
          lures.some((w) => labelSkel === skeleton(token + w) || labelSkel === skeleton(w + token));
        if (hyphenHit || joinedHit) {
          consider(make(b, 'combosquat', 'medium'));
          continue;
        }
      }
      // 5. Brand in a subdomain of an unrelated domain ("gtbank.com.secure-check.xyz", "paypal.evil.top").
      if (token.length >= 4 && (!b.generic || sub.join('.').includes(b.domains[0])) && sub.some((s) => s.split('-').some((p) => skeleton(p) === tokSkel))) {
        consider(make(b, 'brand_in_subdomain', 'high'));
      }
    }
  }
  return best;
}
