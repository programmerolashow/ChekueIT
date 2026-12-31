/**
 * Digital Identity & Impersonation Checker.
 *
 * Answers "is this website / email / sender really who it claims to be?"
 * from evidence ChekueIT can actually gather:
 *   - official-domain match (curated list + ChekueIT-verified organisations)
 *   - lookalike analysis (lookalike.ts)
 *   - RDAP registration age, certificate-transparency first-seen date
 *   - threat-intelligence feeds (existing providers)
 *   - email: free-mail claiming an organisation, display-name/domain mismatch, MX
 *   - message: deterministic impersonation and payment-pressure language
 *
 * It never claims to verify ownership of a social-media account, and it never
 * calls something fraud on similarity or missing information alone.
 */
import { findLookalike, KNOWN_BRANDS, skeleton, splitHost, type KnownBrand, type LookalikeMatch } from './lookalike.ts';
import { loadVerifiedBrands } from './verifiedBrands.ts';
import { communityIntel } from '../community/intel.ts';
import { lookupRdapDomainAge, runThreatIntelligence } from '../threatIntel.ts';
import type { ThreatProviderResult } from '../../types/security.ts';
import type { IdentityClassification, IdentityFinding, IdentityReport } from '../../types/identity.ts';

export type { IdentityClassification, IdentityFinding, IdentityReport } from '../../types/identity.ts';

export interface IdentityInput {
  website?: string;
  email?: string;
  displayName?: string;
  claimedOrganization?: string;
  message?: string;
  disabledProviders?: readonly string[];
}

const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'zoho.com', 'yandex.com',
]);

/** True when a text of some length has almost none of the commonest English words. */
export function notEnglish(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{M}']+/gu) ?? [];
  if (words.length < 6) return /[^\u0000-\u024f\u2000-\u20cf\ufe0f\u{1f000}-\u{1faff}\s]{6,}/u.test(text);
  const common = words.filter((w) => /^(the|to|and|you|your|is|are|of|for|in|on|this|we|have|has|with|it|be|will|from|that|please|my|me|i|not)$/.test(w)).length;
  return common / words.length < 0.08;
}

export const MESSAGE_FLAGS: Array<{ re: RegExp; title: string; detail: string; weight: number }> = [
  { re: /\b(otp|one[- ]time (pass(word)?|code)|pin|cvv|password)\b/i, title: 'Asks for a code, PIN or password', detail: 'Banks and real organisations never ask for your OTP, PIN, CVV or password.', weight: 3 },
  { re: /\b(bvn|nin)\b/i, title: 'Asks for BVN or NIN', detail: 'Requests for BVN or NIN over chat or email are a common identity-theft step.', weight: 2 },
  { re: /\b(social security (number|no)|ssn|national insurance (number|no)|aadhaa?r|passport number|(photo|picture|copy) of your (id|passport|licen[cs]e))\b/i, title: 'Asks for an identity number or document', detail: 'Requests for identity numbers or documents over chat or email are a common identity-theft step.', weight: 2 },
  { re: /\b(any ?desk|team ?viewer|quick ?support|remote access|(computer|device|pc) (has|is|have been|has been) (a virus|infected|hacked))\b/i, title: 'Asks for control of your device', detail: 'Fake support staff use remote-access apps to take money or passwords. Real companies do not call you about a virus.', weight: 3 },
  { re: /\b(new|changed|updated|different) (bank|account|payment) (details|information|account|instructions)\b/i, title: 'Changed payment details', detail: 'Criminals send new bank details that look like they come from a supplier or manager. Call a number you already have before paying.', weight: 3 },
  { re: /\b(guaranteed|risk[- ]free|fixed daily|double your)\b.{0,30}\b(returns?|profits?|income|investment|money)\b/i, title: 'Guaranteed profit', detail: 'No real investment can promise profit. This is the most common sign of investment fraud.', weight: 3 },
  { re: /\b(overpaid|paid (you )?too much|sent (you )?too much|refund (me )?the (difference|excess|balance))\b/i, title: 'Asks you to refund an overpayment', detail: 'The first payment is often fake or reversed later. Wait until your bank confirms the money is yours.', weight: 3 },
  { re: /\b(parcel|package|shipment|delivery)\b.{0,80}\b(on hold|held|customs|unpaid|could not be delivered|reschedule)\b/i, title: 'Parcel or customs problem', detail: 'Fake delivery messages lead to pages that collect card details. Check the tracking number on the courier’s own website.', weight: 2 },
  { re: /\b(processing|registration|activation|clearance|release|delivery|admin(istrative)?) fee\b/i, title: 'Upfront fee requested', detail: 'Paying a fee to receive a prize, job, loan or parcel is the classic advance-fee scam pattern.', weight: 3 },
  { re: /\b(you (have )?won|winner|congratulations|lucky draw|selected (as|for)|giveaway|cash prize)\b/i, title: 'Unexpected prize or selection', detail: 'Unsolicited wins and selections are used to lower your guard.', weight: 2 },
  { re: /\b(urgent(ly)?|immediately|within (24|48) hours|account (will be|has been) (blocked|suspended|restricted|closed)|final (notice|warning))\b/i, title: 'Pressure and deadlines', detail: 'Artificial urgency is used to stop you checking with anyone else.', weight: 2 },
  { re: /\b(transfer|send|pay)\b.{0,40}\b(to (this|the following|my) (account|number)|account (no|number)|opay|palmpay|moniepoint|kuda|zelle|cash ?app|venmo|western union|moneygram|m-?pesa|momo|upi|pix|bizum)\b/i, title: 'Payment to a personal account', detail: 'Real organisations do not ask you to pay into personal or mobile-money accounts sent in a message.', weight: 3 },
  { re: /\b(gift ?card|itunes card|bitcoin|usdt|crypto(currency)?)\b/i, title: 'Payment in gift cards or crypto', detail: 'Requests for gift cards or crypto are almost always scams; the money cannot be recovered.', weight: 3 },
  { re: /\b(click (the|this) link|verify your (account|identity)|update your (details|account|information)|login to (confirm|avoid))\b/i, title: 'Link to "verify" your account', detail: 'Links asking you to verify or update details are the main way login details are stolen.', weight: 2 },
  { re: /\b(do not (tell|share|inform)|keep (this|it) (secret|confidential)|don'?t tell)\b/i, title: 'Asks for secrecy', detail: 'Being told not to tell anyone is a strong manipulation signal.', weight: 2 },
  { re: /\b(job offer|recruitment|hiring|employment)\b.{0,80}\b(fee|pay|payment|training cost|uniform)\b/i, title: 'Job offer that costs money', detail: 'Genuine employers do not charge applicants for jobs, training or uniforms.', weight: 3 },
];

function ref(): string {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const r = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `CHK-ID-${d}-${r}`;
}

export function parseWebsite(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    return /^[^.\s]+(\.[^.\s]+)+$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

export function parseEmail(input: string): { address: string; domain: string; displayName?: string } | null {
  const t = input.trim();
  // Accept "Name <addr@domain>" as well as a bare address.
  const m = /^(?:"?([^"<]*?)"?\s*<)?([^\s<>@]+)@([^\s<>@]+?)>?$/.exec(t);
  if (!m) return null;
  const domain = m[3].toLowerCase().replace(/\.$/, '');
  if (!/^[^.\s]+(\.[^.\s]+)+$/.test(domain)) return null;
  return { address: `${m[2]}@${domain}`, domain, displayName: m[1]?.trim() || undefined };
}

/** Finds the brand a free-text name refers to ("GTBank", "Guaranty Trust", "Kobokash Demo Fintech"). */
export function matchBrandByName(text: string, brands: KnownBrand[]): KnownBrand | null {
  const sk = skeleton(text);
  const words = text.split(/[^\p{L}\p{N}]+/u).map(skeleton);
  if (sk.length < 3) return null;
  let best: { b: KnownBrand; len: number } | null = null;
  for (const b of brands) {
    for (const cand of [b.name, ...b.tokens]) {
      const c = skeleton(cand);
      if (c.length < 3) continue;
      // Short names must stand alone ("Absa", not "Kabsa Grill"); ordinary words must be the whole
      // claim ("Chase", not the person "Chase Miller").
      const inside = b.generic ? c.length >= 9 && sk.includes(c) : c.length >= 6 ? sk.includes(c) : words.includes(c);
      const hit = sk === c || inside || (!b.generic && sk.length >= 5 && c.includes(sk));
      if (hit && (!best || c.length > best.len)) best = { b, len: c.length };
    }
  }
  return best?.b ?? null;
}

const isOfficialFor = (host: string, b: KnownBrand) => b.domains.some((d) => host === d || host.endsWith(`.${d}`));

async function dohMx(domain: string): Promise<boolean | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, {
      headers: { Accept: 'application/dns-json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { Status: number; Answer?: Array<{ type: number }> };
    if (j.Status === 3) return false;
    if (j.Status !== 0) return null;
    return (j.Answer ?? []).some((a) => a.type === 15);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Earliest certificate logged for the registrable domain (crt.sh, free and rate-limited). null = unavailable. */
async function certificateFirstSeen(registrable: string): Promise<{ firstSeen: string | null; available: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://crt.sh/?q=${encodeURIComponent(registrable)}&output=json&deduplicate=Y`, {
      headers: { Accept: 'application/json', 'User-Agent': 'ChekueIT-IdentityCheck/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) return { firstSeen: null, available: false };
    const text = await res.text();
    if (text.length > 3_000_000) return { firstSeen: null, available: false };
    const rows = JSON.parse(text) as Array<{ not_before?: string; entry_timestamp?: string }>;
    let min: string | null = null;
    for (const r of rows) {
      const t = r.not_before ?? r.entry_timestamp;
      if (t && (!min || t < min)) min = t;
    }
    return { firstSeen: min ? new Date(`${min.replace(' ', 'T')}${min.endsWith('Z') ? '' : 'Z'}`).toISOString() : null, available: true };
  } catch {
    return { firstSeen: null, available: false };
  } finally {
    clearTimeout(timer);
  }
}

const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

export async function checkIdentity(input: IdentityInput): Promise<IdentityReport> {
  const findings: IdentityFinding[] = [];
  const verified = await loadVerifiedBrands();
  const verifiedNames = new Set(verified.map((b) => b.name));
  const brands = [...verified, ...KNOWN_BRANDS];

  const websiteDomain = input.website ? parseWebsite(input.website) : null;
  const email = input.email ? parseEmail(input.email) : null;
  const displayName = (input.displayName ?? email?.displayName ?? '').trim();
  const message = (input.message ?? '').slice(0, 4000);

  // Claimed identity: stated organisation first, then the display name.
  const claimText = (input.claimedOrganization ?? '').trim() || displayName;
  const claimed = claimText ? matchBrandByName(claimText, brands) : null;

  let lookalike: LookalikeMatch | null = null;
  let domainAgeDays: number | null = null;
  let certFirstSeen: string | null = null;
  let threatIntel: ThreatProviderResult[] = [];
  let score = 0; // internal: only used to rank evidence into a class
  let officialHits = 0;
  let impersonation = false;
  let ownerName: string | null = null;

  if (input.website && !websiteDomain) findings.push({ source: 'claim', severity: 'info', title: 'Website not understood', detail: 'The website could not be read as a domain name, so it was not checked.' });
  if (input.email && !email) findings.push({ source: 'email', severity: 'info', title: 'Email address not understood', detail: 'The email address could not be parsed, so it was not checked.' });

  if (claimText && !claimed && (input.claimedOrganization ?? '').trim()) {
    findings.push({ source: 'claim', severity: 'info', title: 'Organisation not on ChekueIT’s list', detail: 'ChekueIT does not know this organisation’s official website, so it cannot confirm or rule it out. That is not a warning sign by itself.' });
  }

  // ── Website ───────────────────────────────────────────────────────────
  if (websiteDomain) {
    const owner = brands.find((b) => isOfficialFor(websiteDomain, b));
    if (owner) {
      officialHits++;
      ownerName = owner.name;
      findings.push({
        source: 'official_domain',
        severity: 'positive',
        title: `Official domain of ${owner.name}`,
        detail: `${websiteDomain} is ${verifiedNames.has(owner.name) ? 'registered to an organisation ChekueIT has verified' : 'on ChekueIT’s list of official domains'} for ${owner.name}.`,
      });
      if (claimed && claimed.name !== owner.name) {
        score += 3;
        findings.push({ source: 'claim', severity: 'warning', title: 'Belongs to a different organisation', detail: `The site is ${owner.name}’s, but the claim was ${claimed.name}.` });
      }
    } else {
      lookalike = findLookalike(websiteDomain, verified);
      if (lookalike) {
        impersonation = lookalike.strength === 'high' || (claimed?.name === lookalike.brand);
        score += lookalike.strength === 'high' ? 5 : 3;
        findings.push({ source: 'lookalike', severity: 'danger', title: `Imitates ${lookalike.brand}`, detail: lookalike.evidence });
      } else if (claimed) {
        score += 2;
        findings.push({
          source: 'claim',
          severity: 'warning',
          title: `Not an official ${claimed.name} domain`,
          detail: `${websiteDomain} is not one of ${claimed.name}’s official domains (${claimed.domains.join(', ')}). It may be a partner or an impostor: reach ${claimed.name} through its official domain instead.`,
        });
      }
    }

    if (!owner) {
      const { registrable } = splitHost(websiteDomain);
      const [rdap, ct, intel] = await Promise.all([
        lookupRdapDomainAge(registrable).catch(() => ({ domainAgeDays: null as number | null, status: 'unavailable' })),
        certificateFirstSeen(registrable),
        runThreatIntelligence(`https://${websiteDomain}/`, websiteDomain, input.disabledProviders ?? []).catch(() => [] as ThreatProviderResult[]),
      ]);
      domainAgeDays = rdap.domainAgeDays;
      certFirstSeen = ct.firstSeen;
      threatIntel = intel;
      if (domainAgeDays !== null) {
        if (domainAgeDays < 30) {
          score += 3;
          findings.push({ source: 'domain_age', severity: 'warning', title: 'Registered in the last month', detail: `RDAP shows ${registrable} was registered ${domainAgeDays} day(s) ago. Most impostor sites are days or weeks old.` });
        } else if (domainAgeDays < 180) {
          score += 1;
          findings.push({ source: 'domain_age', severity: 'info', title: 'Recently registered', detail: `RDAP shows ${registrable} is ${domainAgeDays} days old.` });
        } else {
          findings.push({ source: 'domain_age', severity: 'info', title: 'Established domain', detail: `RDAP shows ${registrable} is about ${Math.round(domainAgeDays / 365)} year(s) old. Age alone does not prove who runs it.` });
        }
      } else {
        findings.push({ source: 'domain_age', severity: 'info', title: 'Registration date unavailable', detail: 'The registry did not return a registration date for this domain.' });
      }
      if (ct.available) {
        if (certFirstSeen) {
          const d = daysSince(certFirstSeen);
          if (d < 30) score += 1;
          findings.push({ source: 'certificates', severity: d < 30 ? 'warning' : 'info', title: d < 30 ? 'First certificate issued recently' : 'Certificate history', detail: `Public certificate-transparency logs first show a certificate for ${registrable} on ${certFirstSeen.slice(0, 10)} (${d} days ago).` });
        } else {
          findings.push({ source: 'certificates', severity: 'info', title: 'No certificates logged', detail: `Certificate-transparency logs show no certificate for ${registrable}: it has never served HTTPS publicly.` });
        }
      } else {
        findings.push({ source: 'certificates', severity: 'info', title: 'Certificate history unavailable', detail: 'The certificate-transparency service did not answer in time.' });
      }
      const bad = threatIntel.filter((t) => t.status === 'malicious' || t.status === 'suspicious');
      if (bad.length) {
        score += bad.some((t) => t.status === 'malicious') ? 6 : 3;
        for (const t of bad) findings.push({ source: 'threat_intel', severity: t.status === 'malicious' ? 'danger' : 'warning', title: `${t.provider}: ${t.status}`, detail: t.details });
      }
    }
  }

  // ── Email ─────────────────────────────────────────────────────────────
  if (email) {
    const owner = brands.find((b) => isOfficialFor(email.domain, b));
    const nameBrand = displayName ? matchBrandByName(displayName, brands) : null;
    const claimBrand = claimed ?? nameBrand;
    if (owner && (!claimBrand || claimBrand.name === owner.name)) {
      officialHits++;
      ownerName = ownerName ?? owner.name;
      findings.push({ source: 'email', severity: 'positive', title: `Sent from ${owner.name}’s domain`, detail: `${email.domain} is an official domain of ${owner.name}. Addresses can still be spoofed: check the message headers or reply through the official website if money is involved.` });
    } else if (FREE_MAIL.has(email.domain)) {
      if (claimBrand) {
        // A known organisation never contacts people officially from a free mailbox.
        impersonation = true;
        score += 4;
        findings.push({ source: 'email', severity: 'danger', title: 'Organisation using a free email account', detail: `The sender claims to be ${claimBrand.name} but writes from a free ${email.domain} address. ${claimBrand.name} uses ${claimBrand.domains.join(', ')}.` });
      } else {
        findings.push({ source: 'email', severity: 'info', title: 'Personal email account', detail: `${email.domain} is a free email service: fine for individuals, but no organisation should contact you officially from it.` });
      }
    } else {
      const look = findLookalike(email.domain, verified);
      if (look) {
        impersonation = true;
        lookalike = lookalike ?? look;
        score += 5;
        findings.push({ source: 'email', severity: 'danger', title: `Email domain imitates ${look.brand}`, detail: look.evidence });
      } else if (claimBrand && !isOfficialFor(email.domain, claimBrand)) {
        score += 3;
        findings.push({ source: 'email', severity: 'warning', title: 'Display name and domain do not match', detail: `The sender presents as ${claimBrand.name}, but ${email.domain} is not one of its domains (${claimBrand.domains.join(', ')}).` });
      }
      const mx = await dohMx(email.domain);
      if (mx === false) {
        score += 2;
        findings.push({ source: 'email', severity: 'warning', title: 'Domain cannot receive email', detail: `${email.domain} has no mail servers (MX records), so replies would never arrive. Real organisations' domains accept mail.` });
      }
    }
  }

  // ── Community reports (confirmed only count; corroborated is shown) ───
  const community = await communityIntel([
    ...(websiteDomain ? [{ kind: 'domain' as const, value: websiteDomain }] : []),
    ...(input.website && websiteDomain ? [{ kind: 'url' as const, value: input.website }] : []),
    ...(email ? [{ kind: 'email' as const, value: email.address }, { kind: 'domain' as const, value: email.domain }] : []),
  ]);
  if (community) {
    threatIntel = [...threatIntel, community];
    if (community.status === 'malicious') {
      score += 6;
      findings.push({ source: 'threat_intel', severity: 'danger', title: 'Confirmed community scam reports', detail: community.details });
    } else if (community.status !== 'unavailable') {
      findings.push({ source: 'threat_intel', severity: 'info', title: 'Reported by the community (unconfirmed)', detail: community.details });
    }
  }

  // ── Message text ─────────────────────────────────────────────────────
  let messageWeight = 0;
  if (message.trim()) {
    for (const f of MESSAGE_FLAGS) {
      if (f.re.test(message)) {
        messageWeight += f.weight;
        findings.push({ source: 'message', severity: f.weight >= 3 ? 'danger' : 'warning', title: f.title, detail: f.detail });
      }
    }
    if (notEnglish(message)) findings.push({ source: 'message', severity: 'info', title: 'Message may not be in English', detail: 'The automatic wording check knows mostly English phrases, so it can miss warning signs in this message.' });
    if (!messageWeight) findings.push({ source: 'message', severity: 'info', title: 'No common scam phrases found', detail: 'The message did not match ChekueIT’s list of known pressure and payment-request patterns. That does not make it genuine.' });
    score += Math.min(messageWeight, 8);
  }

  // ── Classification ───────────────────────────────────────────────────
  let classification: IdentityClassification;
  let confidence: IdentityReport['confidence'];
  const malicious = threatIntel.some((t) => t.status === 'malicious');
  if (malicious && officialHits && score >= 6) officialHits = 0; // a confirmed report outranks a domain-list match
  if (impersonation) {
    classification = 'impersonating';
    confidence = score >= 8 || malicious ? 'high' : 'medium';
  } else if (score >= 3 || messageWeight >= 3) {
    classification = 'suspicious';
    confidence = score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low';
  } else if (officialHits > 0 && score === 0) {
    classification = 'confirmed';
    confidence = officialHits > 1 ? 'high' : 'medium';
  } else {
    classification = 'unverified';
    confidence = 'low';
  }

  const who = claimed?.name ?? ownerName ?? lookalike?.brand ?? websiteDomain ?? email?.domain ?? 'this identity';
  const summary = {
    confirmed: `The domain checked belongs to ${who}. That confirms the address, not the person: still never share codes or PINs.`,
    unverified: `ChekueIT could not confirm ${who}. Nothing here proves it is fake, but nothing proves it is genuine either.`,
    suspicious: `Warning signs were found. Treat ${who} as untrusted until you confirm it through an official channel.`,
    impersonating: `This looks like someone imitating ${lookalike?.brand ?? who}. Do not reply, pay or enter details.`,
  }[classification];

  const official = claimed ?? (lookalike ? brands.find((b) => b.name === lookalike!.brand) ?? null : null);
  const nextSteps: string[] = [];
  if (classification === 'impersonating' || classification === 'suspicious') {
    nextSteps.push('Do not send money, codes, PINs, identity numbers or documents.');
    if (official) nextSteps.push(`Contact ${official.name} directly through ${official.domains[0]} or the number printed on your card or official documents.`);
    nextSteps.push('Report it in ChekueIT Community reports so others can be warned once a moderator confirms it.');
  } else if (classification === 'unverified') {
    nextSteps.push(official ? `Confirm through ${official.name}’s official channel (${official.domains[0]}) before acting.` : 'Find the organisation’s official website yourself (not from the message) and confirm there.');
    nextSteps.push('Be cautious with any request for payment or personal details.');
  } else {
    nextSteps.push('You are on the official domain. Keep checking the address bar before you log in or pay.');
  }

  return {
    referenceId: ref(),
    timestamp: new Date().toISOString(),
    input: {
      website: input.website?.slice(0, 300),
      email: input.email?.slice(0, 300),
      displayName: displayName.slice(0, 120) || undefined,
      claimedOrganization: input.claimedOrganization?.slice(0, 120),
      messageExcerpt: message ? message.slice(0, 280) : undefined,
    },
    claimedIdentity: claimed ? { name: claimed.name, officialDomains: claimed.domains, verifiedByChekueIT: verifiedNames.has(claimed.name) } : null,
    examined: { websiteDomain: websiteDomain ?? undefined, emailDomain: email?.domain },
    classification,
    confidence,
    summary,
    findings,
    lookalike,
    domainAgeDays,
    certificateFirstSeen: certFirstSeen,
    threatIntel,
    nextSteps,
    limits: [
      'ChekueIT cannot confirm who owns a social-media account or phone number; only the platform or the organisation can.',
      'An official domain confirms where a message or site comes from, not what the person behind it intends.',
      'Similarity to a brand is evidence, not proof: some lookalike domains are harmless.',
    ],
  };
}
