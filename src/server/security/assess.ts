/**
 * Wi-Fi and device exposure assessments. Pure and deterministic: no network,
 * no AI. A missing answer is a gap, never a problem and never a pass, and no
 * wording here calls a network safe.
 *
 * Score: each warning removes a share of the remaining trust, so
 * risk = 1 - product(1 - weight). Two small warnings never outweigh a big one.
 */
import { editDistance, findLookalike, KNOWN_BRANDS, skeleton } from '../identity/lookalike.ts';
import { isPrivateOrReservedIp } from '../ssrf.ts';
import { isIP } from '../ip.ts';
import {
  PLACES, PLATFORMS, PORTAL_REQUESTS, SIMILAR_NAMES, WIFI_SECURITY, YES_NO,
  type AssessmentChange, type DeviceInput, type RiskLevel, type SecurityAssessment, type SecurityFinding, type WifiInput,
} from '../../shared/networkSecurity.ts';
import { CHECKLISTS, checklistOf, questionsFor } from '../../shared/securityChecklists.ts';

export type AssessmentResult = Omit<SecurityAssessment, 'id' | 'createdAtIso'>;
export class SecurityInputError extends Error {}

type Raw = Record<string, unknown> | null | undefined;
const pick = <T extends string>(v: unknown, options: ReadonlyArray<readonly [T, string]>, fallback: T, name: string): T => {
  if (v === undefined || v === null || v === '') return fallback;
  const hit = options.find(([o]) => o === v);
  if (!hit) throw new SecurityInputError(`Choose a valid answer for ${name}.`);
  return hit[0];
};
// Control and direction-changing characters could disguise a name on screen.
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, max) : '');

export function parseWifiInput(b: Raw): WifiInput {
  if (!b || typeof b !== 'object') throw new SecurityInputError('Tell us about the network first.');
  const requests = Array.isArray(b.portalRequests) ? b.portalRequests : [];
  return {
    ssid: text(b.ssid, 64),
    place: pick(b.place, PLACES, 'other', 'the place'),
    security: pick(b.security, WIFI_SECURITY, 'unknown', 'the security type'),
    nameConfirmed: pick(b.nameConfirmed, YES_NO, 'unsure', 'the network name'),
    officialName: text(b.officialName, 64),
    similarNames: pick(b.similarNames, SIMILAR_NAMES, 'unsure', 'similar names'),
    portalRequests: PORTAL_REQUESTS.map(([v]) => v).filter((v) => requests.includes(v)),
    portalUrl: text(b.portalUrl, 2048),
    certificateWarning: pick(b.certificateWarning, YES_NO, 'unsure', 'the security warning'),
    connectedNow: b.connectedNow === true,
    connectionType: text(b.connectionType, 20),
  };
}

export function parseDeviceInput(b: Raw): DeviceInput {
  if (!b || typeof b !== 'object' || !b.platform) throw new SecurityInputError('Choose your device first.');
  const platform = pick(b.platform, PLATFORMS, 'android', 'your device');
  const kind = pick(b.kind, CHECKLISTS.map((c) => [c.kind, c.label] as const), 'device_exposure', 'the check');
  const given = (b.answers && typeof b.answers === 'object' ? b.answers : {}) as Record<string, unknown>;
  return { kind, platform, answers: Object.fromEntries(questionsFor(kind, platform).map((q) => [q.id, pick(given[q.id], YES_NO, 'unsure', 'each question')])) };
}

export const riskOf = (findings: SecurityFinding[]) => Math.round(100 * (1 - findings.reduce((left, f) => left * (1 - f.weight / 100), 1)));
export const levelOf = (score: number): Exclude<RiskLevel, 'inconclusive'> => (score >= 80 ? 'critical' : score >= 55 ? 'high' : score >= 25 ? 'moderate' : 'low');

const SECURITY_FINDING: Record<WifiInput['security'], SecurityFinding | null> = {
  unknown: null,
  open: { title: 'Open network', detail: 'It has no password, so the Wi-Fi itself does not encrypt your traffic. People nearby can record anything a site or app sends without its own encryption (HTTPS).', severity: 'warning', source: 'user', weight: 40 },
  wep: { title: 'WEP security is broken', detail: 'WEP can be cracked in minutes. Treat it like an open network.', severity: 'danger', source: 'user', weight: 60 },
  wpa: { title: 'Outdated WPA security', detail: 'The first version of WPA has known weaknesses and was replaced by WPA2 and WPA3.', severity: 'warning', source: 'user', weight: 30 },
  wpa2: { title: 'WPA2 encryption', detail: 'WPA2 encrypts traffic between your device and the router.', severity: 'positive', source: 'user', weight: 0 },
  wpa3: { title: 'WPA3 encryption', detail: 'WPA3 is the current standard. It encrypts traffic and protects better against password guessing.', severity: 'positive', source: 'user', weight: 0 },
  owe: { title: 'Encrypted, but anyone can join', detail: 'Enhanced Open encrypts your traffic, but it does not prove who runs the hotspot.', severity: 'info', source: 'user', weight: 10 },
  protected: { title: 'Has a password', detail: 'The network asks for a password, but the type of protection is not known. Your phone usually shows it in the network’s details.', severity: 'info', source: 'user', weight: 8 },
};

const PORTAL_FINDING: Partial<Record<WifiInput['portalRequests'][number], SecurityFinding>> = {
  contact: { title: 'The sign-in page asks for contact details', detail: 'This is common on public Wi-Fi. They may be used for marketing.', severity: 'info', source: 'user', weight: 3 },
  password: { title: 'The sign-in page asks for an account password', detail: 'Joining Wi-Fi does not need your email or social media password. Fake hotspots use pages like this to steal accounts.', severity: 'danger', source: 'user', weight: 58 },
  card: { title: 'The sign-in page asks for card details', detail: 'Some paid hotspots do this, but fake ones do too. Pay only after staff confirm the page.', severity: 'warning', source: 'user', weight: 45 },
  codes: { title: 'The sign-in page asks for an OTP, PIN, BVN or NIN', detail: 'No Wi-Fi network needs these. This is a strong sign of a scam.', severity: 'danger', source: 'user', weight: 80 },
  install: { title: 'It asks you to install something', detail: 'An app, profile or certificate from a hotspot can let its owner read your traffic or control the device. Some schools and employers do this on their own networks, so confirm with their IT staff.', severity: 'danger', source: 'user', weight: 60 },
};

const GENERIC_NAME = /^(free|public|guest|open)?[\s_-]*(airport|hotel|mall|cafe|café)?[\s_-]*(free|public|guest|open)?[\s_-]*(wi-?fi|internet|hotspot|network)[\s_-]*(free|guest|open)?$/i;
const digitsForLetters = /[a-z][013457][a-z]|[^\p{ASCII}]/iu;

/** Compares the name on the phone with the one staff gave. */
function compareNames(seen: string, official: string): SecurityFinding | null {
  if (!seen || !official) return null;
  if (seen === official) return { title: 'The name matches', detail: `“${seen}” is the name you were given. Anyone can copy a name, so this alone does not prove who runs it.`, severity: 'info', source: 'comparison', weight: 0 };
  const [a, b] = [skeleton(seen), skeleton(official)];
  const close = a.length >= 4 && (a === b || editDistance(a, b, 2) <= (b.length >= 9 ? 2 : 1));
  if (close) return { title: 'The name is close, but not the same', detail: `Your device shows “${seen}”, but you were given “${official}”. Fake hotspots often use a name that is almost right. It can also be a typing mistake, so check with staff.`, severity: 'warning', source: 'comparison', weight: 35 };
  return { title: 'The name is different from the one you were given', detail: `Your device shows “${seen}”, but you were given “${official}”.`, severity: 'warning', source: 'comparison', weight: 30 };
}

/** A name that spells a known brand with swapped characters. A plain brand name is only a note: anyone may use it. */
function brandInName(ssid: string): SecurityFinding | null {
  const words = ssid.split(/[\s_.-]+/).filter(Boolean);
  for (const b of KNOWN_BRANDS) {
    for (const token of b.tokens) {
      if (token.length < 4) continue;
      const hit = words.find((w) => skeleton(w) === skeleton(token));
      if (!hit) continue;
      if (hit.toLowerCase() !== token && digitsForLetters.test(hit)) {
        return { title: `The name imitates ${b.name}`, detail: `“${hit}” uses swapped characters to look like ${b.name}.`, severity: 'warning', source: 'comparison', weight: 35 };
      }
      return { title: `The name mentions ${b.name}`, detail: `Anyone can put a company’s name on a hotspot. This does not show that ${b.name} runs it.`, severity: 'info', source: 'comparison', weight: 0 };
    }
  }
  return null;
}

function portalAddress(raw: string, asksForSecrets: boolean): { findings: SecurityFinding[]; domain: string | null } {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new SecurityInputError('The sign-in page address is not valid. Copy it from the address bar, or leave it empty.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SecurityInputError('The sign-in page address must start with http:// or https://.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const findings: SecurityFinding[] = [];
  const local = isIP(host) ? isPrivateOrReservedIp(host) : /(^localhost$|\.(local|lan|home|internal)$)/i.test(host);
  if (local) findings.push({ title: 'The sign-in page is on the local network', detail: `${host} is served by the hotspot itself. That is normal, but its owner cannot be looked up.`, severity: 'info', source: 'comparison', weight: 0 });
  else {
    const look = findLookalike(host);
    if (look) findings.push({ title: `The sign-in page imitates ${look.brand}`, detail: look.evidence, severity: 'danger', source: 'comparison', weight: 58 });
  }
  if (/^http:/i.test(raw) && asksForSecrets) findings.push({ title: 'The sign-in page is not encrypted', detail: 'The address starts with http://, so others on the network could read what you type.', severity: 'danger', source: 'comparison', weight: 30 });
  return { findings, domain: host.slice(0, 200) };
}

/** What ChekueIT's own server saw of the connection. */
export interface MeasuredConnection { tlsVersion?: string }

export function assessWifi(input: WifiInput, measured: MeasuredConnection = {}): AssessmentResult {
  const isPublic = input.place !== 'home' && input.place !== 'work';
  const findings: SecurityFinding[] = [];
  const gaps: string[] = [];
  const add = (f: SecurityFinding | null | undefined) => f && findings.push(f);

  add(SECURITY_FINDING[input.security]);
  if (input.security === 'unknown') gaps.push('The type of Wi-Fi protection is not known.');
  if (isPublic) add({ title: 'Shared with strangers', detail: 'Other people use this network, and some networks let connected devices reach each other.', severity: 'info', source: 'user', weight: 10 });
  if (isPublic && ['protected', 'wpa', 'wpa2'].includes(input.security)) add({ title: 'Everyone has the same password', detail: 'When a password is shared with all customers, it does not keep the other customers out.', severity: 'info', source: 'user', weight: 7 });

  const compared = compareNames(input.ssid, input.officialName);
  add(compared);
  if (input.nameConfirmed === 'yes' && (!compared || compared.weight === 0)) add({ title: 'Name confirmed with the venue', detail: 'You said staff or an official sign gave this name. A fake hotspot can still copy it.', severity: 'positive', source: 'user', weight: 0 });
  if (input.nameConfirmed === 'no' && isPublic && !compared) add({ title: 'Nobody confirmed the name', detail: 'Anyone can create a hotspot with any name. Ask staff for the exact one.', severity: 'warning', source: 'user', weight: 20 });
  if (input.nameConfirmed === 'unsure' && isPublic && !compared) gaps.push('The network name was not confirmed with staff.');

  if (!input.ssid) gaps.push('No network name was given, so it was not compared with anything.');
  else {
    add(brandInName(input.ssid));
    if (isPublic && GENERIC_NAME.test(input.ssid)) add({ title: 'A name anyone could use', detail: `“${input.ssid}” does not say who runs the network. Fake hotspots often use general names like this.`, severity: 'warning', source: 'comparison', weight: 12 });
  }

  if (input.similarNames === 'same_lock') add({ title: 'More than one network with this name', detail: 'Large venues often have several routers with one name, so this can be normal. A copied hotspot looks the same.', severity: 'info', source: 'user', weight: 8 });
  if (input.similarNames === 'mixed_lock') add({ title: 'A locked and an open network share a similar name', detail: 'This is a common sign of a copied (“evil twin”) hotspot. Venues do sometimes run an open guest network, so ask staff which one is theirs.', severity: 'danger', source: 'user', weight: 45 });
  if (input.similarNames === 'unsure' && isPublic) gaps.push('You have not looked for other networks with a similar name.');

  for (const r of input.portalRequests) add(PORTAL_FINDING[r]);
  if (input.portalUrl) {
    const secrets = input.portalRequests.some((r) => r === 'password' || r === 'card' || r === 'codes');
    const p = portalAddress(input.portalUrl, secrets);
    findings.push(...p.findings);
    gaps.push(`The sign-in page (${p.domain}) was only compared with known names. Run Check a link for a full check.`);
  }
  if (input.certificateWarning === 'yes') add({ title: 'A security warning appeared', detail: 'A certificate warning on this network can mean someone is between you and the site. Sign-in pages can also cause one, so stop and try the site again on mobile data.', severity: 'danger', source: 'user', weight: 55 });

  if (!input.connectedNow) gaps.push('The connection was not measured, because you are not using this network now.');
  else if (input.connectionType === 'cellular') gaps.push('The connection was not measured: your browser says you are on mobile data, not Wi-Fi.');
  else if (measured.tlsVersion) add({ title: 'Your connection to ChekueIT was encrypted', detail: `This request reached us over ${measured.tlsVersion.replace('TLSv', 'TLS ')}. It says nothing about other apps or sites.`, severity: 'info', source: 'measured', weight: 0 });
  else gaps.push('The connection could not be measured.');
  gaps.push('DNS settings, other devices and the router were not checked. A web page cannot read them.');

  const score = riskOf(findings);
  // Too little to go on for a low result: say so instead of reassuring.
  const missingBasics = input.security === 'unknown' || (isPublic && input.nameConfirmed === 'unsure' && !compared);
  const inconclusive = score < 25 && missingBasics;
  const level: RiskLevel = inconclusive ? 'inconclusive' : levelOf(score);
  const danger = level === 'high' || level === 'critical';

  const secrets = input.portalRequests.some((r) => r === 'password' || r === 'card' || r === 'codes');
  const actions = [
    ...(danger ? ['Disconnect, forget this network and use mobile data.'] : []),
    ...(secrets ? ['If you already typed a password, change it on mobile data. If you gave card details or a code, call your bank now on its official number.'] : []),
    ...(input.portalRequests.includes('install') ? ['Do not install anything the network asks for. If you did, remove the app, profile or certificate in Settings.'] : []),
    ...(isPublic && (input.nameConfirmed !== 'yes' || compared?.weight) ? ['Ask staff for the exact network name before you join.'] : []),
    ...(input.security === 'unknown' || input.security === 'protected' ? ['Open the network’s details on your device to see its security type, then check again.'] : []),
    ...(!isPublic && ['open', 'wep', 'wpa'].includes(input.security) ? ['Change the router’s security to WPA3, or WPA2 if it has no WPA3, and set a new password.'] : []),
    ...(isPublic || level !== 'low' ? ['Leave banking and other sensitive accounts for mobile data.'] : []),
    ...(isPublic ? ['Turn off file sharing and auto-join. The device check shows you where.'] : ['Keep the router updated and change its default admin password.']),
    'Never continue past a certificate warning.',
  ].slice(0, 6);

  const warnings = findings.filter((f) => f.severity === 'warning' || f.severity === 'danger').sort((a, b) => b.weight - a.weight);
  const summary = inconclusive
    ? 'There is not enough information to rate this network. Fill in what is missing below and check again.'
    : warnings.length
      ? `${warnings.length === 1 ? 'One warning sign' : `${warnings.length} warning signs`} found. The most important: ${midSentence(warnings[0].title)}.`
      : 'No warning signs in what was checked. That is not proof that the network is safe.';

  return {
    kind: 'wifi', subject: input.ssid || `${PLACES.find(([v]) => v === input.place)![1]} Wi-Fi`, level, score: inconclusive ? null : score, summary, findings, gaps, actions,
    limits: [
      'This is not a scan. Most of it rests on your answers, so it is only as accurate as they are.',
      'It cannot prove who runs a hotspot. Two networks with the same name may or may not be the same.',
      'A VPN encrypts traffic to the VPN company. It does not stop phishing, malware or every attack from the same network.',
    ],
  };
}

/** "Open network" becomes "open network", but "WEP security" stays as it is. */
const midSentence = (title: string) => (/^[A-Z][A-Z\d]/.test(title) ? title : title.charAt(0).toLowerCase() + title.slice(1));

const warned = (r: Pick<AssessmentResult, 'findings'>) => r.findings.filter((f) => f.severity === 'warning' || f.severity === 'danger').map((f) => f.title);

/** What is different from the check before. An earlier warning whose question was skipped this time is not called gone. */
export function compareAssessments(now: AssessmentResult, before: AssessmentResult & { createdAtIso: string }): AssessmentChange {
  const [a, b] = [warned(now), warned(before)];
  return {
    previousAtIso: before.createdAtIso, previousScore: before.score,
    added: a.filter((t) => !b.includes(t)),
    gone: b.filter((t) => !a.includes(t) && !now.gaps.some((g) => g.endsWith(t))),
  };
}

/** Device, DNS, app privacy and Bluetooth: one question at a time, from the person's own answers. */
export function assessDevice(input: DeviceInput): AssessmentResult {
  const { kind, platform } = input;
  const questions = questionsFor(kind, platform);
  const findings: SecurityFinding[] = [];
  const gaps: string[] = [];
  const actions: Array<{ text: string; weight: number }> = [];
  for (const q of questions) {
    const a = input.answers[q.id];
    if (a !== 'yes' && a !== 'no') {
      gaps.push(`Not answered: ${q.question}`);
      continue;
    }
    if (a === q.good) findings.push({ title: q.question, detail: `You answered ${a}. That is the safer answer.`, severity: 'positive', source: 'user', weight: 0 });
    else {
      findings.push({ title: q.question, detail: `You answered ${a}. ${q.risk}`, severity: q.weight >= 35 ? 'danger' : 'warning', source: 'user', weight: q.weight });
      actions.push({ text: q.how[platform]!, weight: q.weight });
    }
  }
  const score = riskOf(findings);
  const inconclusive = score < 25 && gaps.length * 2 > questions.length;
  const warnings = findings.filter((f) => f.weight > 0);
  gaps.push(checklistOf(kind).gap);
  return {
    kind, subject: PLATFORMS.find(([v]) => v === platform)![1], level: inconclusive ? 'inconclusive' : levelOf(score), score: inconclusive ? null : score,
    summary: inconclusive
      ? 'Too few questions were answered to rate this device.'
      : warnings.length
        ? warnings.length === 1 ? 'One answer raises the risk. Start with the first step below.' : `${warnings.length} answers raise the risk. Start with the first step below.`
        : 'No warning signs in your answers. That is not proof that the device is safe.',
    findings: findings.sort((a, b) => b.weight - a.weight), gaps,
    actions: actions.length ? actions.sort((a, b) => b.weight - a.weight).map((a) => a.text) : ['Check again after a system update or when you get a new device.'],
    limits: ['ChekueIT did not read or change any setting. This result rests on your answers.', 'Menu names differ between phone makers and system versions. Search in Settings if you cannot find one.'],
  };
}
