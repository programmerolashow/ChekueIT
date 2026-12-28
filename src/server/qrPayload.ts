/**
 * QR payload parsing and the plain-language QR verdict.
 *
 * Pure and deterministic. Parses the payload kinds people meet in any
 * country: links, EMVCo merchant codes (NQR, Pix, PayNow, QRIS and others), SEPA and
 * Swiss bank transfer codes, UPI, crypto, Wi-Fi, contact cards and sign-in codes. Nothing here fetches anything.
 */
import type { UrlAnalysisReport } from '../types/security.ts';

export type QrPayloadKind = 'url' | 'emv_merchant' | 'payment_uri' | 'wifi' | 'vcard' | 'phone' | 'sms' | 'email' | 'authentication' | 'app' | 'location' | 'event' | 'text';

export interface QrPayloadDetails {
  kind: QrPayloadKind;
  /** Human label, e.g. "NQR / EMV merchant payment code". */
  label: string;
  fields: Array<{ label: string; value: string }>;
  /** Plain-English cautions derived from the content. */
  notes: string[];
}

const MAX_FIELD = 200;
const clip = (s: string) => (s.length > MAX_FIELD ? `${s.slice(0, MAX_FIELD)}…` : s);

/** ISO 4217 numeric codes, as EMV codes carry them. An unlisted one is shown as its number. */
const CURRENCIES: Record<string, string> = Object.fromEntries(
  [
    '566NGN840USD978EUR826GBP936GHS404KES710ZAR952XOF950XAF834TZS800UGX646RWF230ETB967ZMW072BWP818EGP504MAD788TND480MUR356INR',
    '586PKR050BDT144LKR524NPR702SGD458MYR360IDR764THB704VND608PHP116KHR418LAK104MMK156CNY344HKD901TWD392JPY410KRW784AED682SAR',
    '634QAR414KWD048BHD512OMR400JOD376ILS949TRY036AUD554NZD124CAD986BRL484MXN032ARS170COP152CLP604PEN756CHF752SEK578NOK208DKK',
    '985PLN203CZK348HUF946RON980UAH643RUB398KZT860UZS',
  ].flatMap((row) => row.match(/.{6}/g)!).map((c) => [c.slice(0, 3), c.slice(3)]),
);

export const PAYMENT_URI = /^(?:upi:\/\/|(?:payto|bitcoin|bitcoincash|ethereum|litecoin|lightning|dogecoin|monero|solana|usdt|tron|swish|wxp|paypal):)/i;

/** True, false, or null when the text is not shaped like an IBAN. The check digits prove a typo, never the owner. */
export function ibanValid(raw: string): boolean | null {
  const v = raw.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return null;
  let rest = 0;
  for (const ch of v.slice(4) + v.slice(0, 4)) for (const d of String(parseInt(ch, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

/** The same payload without the secret of a sign-in code, which must never be stored or shown. */
export const hideSecrets = (payload: string) =>
  /^otpauth-migration:/i.test(payload) ? 'otpauth-migration://(hidden)'
    : /^FIDO:/i.test(payload) ? 'FIDO:/(hidden)'
    : /^otpauth:/i.test(payload) ? payload.replace(/([?&]secret=)[^&#]*/gi, '$1(hidden)') : payload;

const TRANSFER_NOTE = 'ChekueIT read these details from the code and has not verified the recipient. Compare the name and account number with an invoice or contact you already trust before you pay.';

/** Bank transfer codes: "BCD" (SEPA, used in the EU) and "SPC" (Swiss QR-bill). Fields are lines in a fixed order. */
function parseBankTransfer(p: string): QrPayloadDetails | null {
  const l = p.split(/\r?\n/).map((x) => x.trim());
  const swiss = l[0] === 'SPC';
  if (!swiss && (l[0] !== 'BCD' || l[3] !== 'SCT')) return null;
  const account = swiss ? l[3] : l[6];
  const name = l[5];
  const amount = swiss ? [l[19], l[18]].filter(Boolean).join(' ') : (l[7] ?? '').replace(/^([A-Z]{3})/, '$1 ');
  const reference = swiss ? l[28] : l[9] || l[10];
  if (!account) return null;
  const ok = ibanValid(account) === true;
  const fields: QrPayloadDetails['fields'] = [];
  if (name) fields.push({ label: 'Recipient name', value: clip(name) });
  fields.push({ label: 'Account', value: clip(account) }, { label: 'Account check', value: ok ? 'Valid' : 'Does not match' });
  fields.push({ label: 'Amount', value: /\d/.test(amount) ? clip(amount) : 'Not set (you type it in)' });
  if (reference) fields.push({ label: 'Payment reference', value: clip(reference) });
  return { kind: 'payment_uri', label: swiss ? 'Swiss QR-bill' : 'SEPA bank transfer code', fields, notes: [...(ok ? [] : ['The account number in this code fails its own check digits, so it was mistyped, damaged or changed.']), TRANSFER_NOTE] };
}

/** EMVCo merchant-presented QR (used by NQR): TLV with 2-digit tag and 2-digit length. */
export function parseEmvTlv(payload: string): Map<string, string> | null {
  const out = parseTlv(payload);
  return out?.get('00') === '01' ? out : null;
}

function parseTlv(payload: string): Map<string, string> | null {
  const out = new Map<string, string>();
  let i = 0;
  while (i < payload.length) {
    if (i + 4 > payload.length) return null;
    const tag = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(tag) || !Number.isInteger(len) || len < 0 || i + 4 + len > payload.length) return null;
    out.set(tag, payload.slice(i + 4, i + 4 + len));
    i += 4 + len;
  }
  return out;
}

/** CRC-16/CCITT-FALSE over the payload up to and including "6304", as EMVCo specifies. */
export function emvCrc(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Splits WIFI:T:WPA;S:name;P:pass;; honouring backslash escapes. */
export function parseWifi(payload: string): Record<string, string> {
  const body = payload.replace(/^wifi:/i, '');
  const out: Record<string, string> = {};
  let key = '';
  let val = '';
  let inKey = true;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && i + 1 < body.length) {
      (inKey ? (key += body[++i]) : (val += body[++i]));
      continue;
    }
    if (inKey && ch === ':') {
      inKey = false;
    } else if (!inKey && ch === ';') {
      if (key) out[key.toUpperCase()] = val;
      key = '';
      val = '';
      inKey = true;
    } else if (inKey) key += ch;
    else val += ch;
  }
  if (key && !inKey) out[key.toUpperCase()] = val;
  return out;
}

function vcardField(payload: string, name: string): string | null {
  const m = new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.+)$`, 'im').exec(payload);
  return m ? m[1].trim() : null;
}

export function parseQrPayload(raw: string): QrPayloadDetails {
  const p = raw.trim();
  const lower = p.toLowerCase();

  if (/^https?:\/\//i.test(p)) return { kind: 'url', label: 'Web link', fields: [{ label: 'Link', value: clip(p) }], notes: [] };

  // NQR / EMVCo merchant code: starts with "000201".
  if (p.startsWith('000201')) {
    const tlv = parseEmvTlv(p);
    if (tlv) {
      const fields: QrPayloadDetails['fields'] = [];
      const notes: string[] = [];
      const name = tlv.get('59');
      const city = tlv.get('60');
      const amount = tlv.get('54');
      const currency = tlv.get('53');
      if (name) fields.push({ label: 'Merchant name', value: clip(name) });
      if (city) fields.push({ label: 'City', value: clip(city) });
      if (amount) fields.push({ label: 'Amount', value: `${currency ? (CURRENCIES[currency] ?? currency) : ''} ${amount}`.trim() });
      else fields.push({ label: 'Amount', value: 'Not set (you type it in)' });
      if (currency && !amount) fields.push({ label: 'Currency', value: CURRENCIES[currency] ?? currency });
      fields.push({ label: 'Code type', value: tlv.get('01') === '12' ? 'Single-use (dynamic)' : 'Reusable (static)' });
      // Tags 26-51 hold the payment scheme's own account details for the merchant.
      for (let t = 26; t <= 51; t++) {
        const account = parseTlv(tlv.get(String(t)) ?? '');
        if (!account?.size) continue;
        const scheme = account.get('00');
        if (scheme) fields.push({ label: 'Payment provider', value: clip(scheme) });
        const ids = [...account].filter(([k, v]) => k !== '00' && v).map(([, v]) => v);
        if (ids.length) fields.push({ label: 'Merchant ID', value: clip(ids.join(' / ')) });
      }
      const country = tlv.get('58');
      if (country) fields.push({ label: 'Country', value: clip(country) });
      const extra = parseTlv(tlv.get('62') ?? '');
      const reference = extra?.get('05') ?? extra?.get('01');
      if (reference) fields.push({ label: 'Payment reference', value: clip(reference) });
      if (extra?.get('08')) fields.push({ label: 'Purpose', value: clip(extra.get('08')!) });
      if (country?.toUpperCase() === 'NG' && currency && currency !== '566') notes.push('The code says the merchant is in Nigeria but asks for a currency other than naira. Ask the merchant before paying.');
      if (!name) notes.push('The code does not name the merchant.');
      const crc = tlv.get('63');
      if (crc) {
        const idx = p.lastIndexOf('6304');
        const ok = idx >= 0 && emvCrc(p.slice(0, idx + 4)) === crc.toUpperCase();
        fields.push({ label: 'Checksum', value: ok ? 'Valid' : 'Does not match' });
        if (!ok) notes.push('The code’s checksum does not match its content: it was edited or damaged. Do not pay with it.');
      }
      notes.push('ChekueIT read these details from the code and has not verified the recipient. Before you pay, check that the merchant name your banking app shows matches the business in front of you. A sticker can be placed over a genuine code.');
      return { kind: 'emv_merchant', label: !country || country.toUpperCase() === 'NG' ? 'NQR / EMV merchant payment code' : 'Merchant payment code', fields, notes };
    }
  }

  if (/^(BCD|SPC)\r?\n/.test(p)) {
    const transfer = parseBankTransfer(p);
    if (transfer) return transfer;
  }

  if (/^otpauth(-migration)?:/i.test(p) || /^fido:\//i.test(p)) {
    const fields: QrPayloadDetails['fields'] = [];
    if (lower.startsWith('otpauth:')) {
      try {
        const u = new URL(p);
        const issuer = u.searchParams.get('issuer');
        if (issuer) fields.push({ label: 'Service', value: clip(issuer) });
        const who = decodeURIComponent(u.pathname.replace(/^\/+(?:totp\/|hotp\/)?/, ''));
        if (who) fields.push({ label: 'Account name', value: clip(who) });
      } catch {
        /* the label is enough */
      }
      fields.push({ label: 'Secret', value: 'Hidden' });
    }
    return {
      kind: 'authentication',
      label: lower.startsWith('fido:') ? 'Passkey sign-in code' : 'Authenticator app code',
      fields,
      notes: ['Only scan a sign-in code that you asked for, on a screen in front of you. Never scan one that someone sent you, and never share a photo of it.'],
    };
  }

  if (/^(market|itms-apps|itms-appss|itms-services|intent):/i.test(p)) {
    const outside = /^(itms-services|intent):/i.test(p);
    return {
      kind: 'app',
      label: 'App link',
      fields: [{ label: 'App', value: clip(/[?&]id=([\w.]+)/.exec(p)?.[1] ?? p) }],
      notes: [outside ? 'This code can open or install an app without the official app store. Do not continue unless you fully trust the source.' : 'Check the developer name, reviews and number of downloads in the app store before you install.'],
    };
  }

  if (/^geo:/i.test(p)) return { kind: 'location', label: 'Map location', fields: [{ label: 'Location', value: clip(p.slice(4)) }], notes: [] };

  if (/^begin:(vcalendar|vevent)/i.test(p)) {
    const fields: QrPayloadDetails['fields'] = [];
    for (const [k, label] of [['SUMMARY', 'Event'], ['LOCATION', 'Location'], ['DESCRIPTION', 'Note'], ['URL', 'Website']] as const) {
      const v = vcardField(p, k);
      if (v) fields.push({ label, value: clip(v) });
    }
    return { kind: 'event', label: 'Calendar event', fields, notes: ['An event can hold links and phone numbers. Check them before you use them.'] };
  }

  if (lower.startsWith('mecard:')) {
    const card = parseWifi(p.replace(/^mecard:/i, 'wifi:'));
    const fields = ([['N', 'Name'], ['ORG', 'Organisation'], ['TEL', 'Phone'], ['EMAIL', 'Email'], ['URL', 'Website']] as const).filter(([k]) => card[k]).map(([k, label]) => ({ label, value: clip(card[k]) }));
    return { kind: 'vcard', label: 'Contact card', fields, notes: ['A contact card can claim any name. Confirm the number through an official channel before trusting it.'] };
  }

  if (lower.startsWith('wifi:')) {
    const w = parseWifi(p);
    const security = (w.T ?? '').toUpperCase() || 'NONE';
    const fields = [
      { label: 'Network name', value: clip(w.S ?? '(hidden)') },
      { label: 'Security', value: security === 'NOPASS' || security === 'NONE' ? 'Open (no password)' : security },
      { label: 'Password', value: w.P ? `${'•'.repeat(Math.min(w.P.length, 12))} (${w.P.length} characters)` : 'None' },
    ];
    if (w.H === 'true') fields.push({ label: 'Hidden network', value: 'Yes' });
    const notes: string[] = [];
    if (security === 'NOPASS' || security === 'NONE' || !w.P) notes.push('This is an open network: anyone nearby can watch unencrypted traffic. Avoid banking or logins on it.');
    if (security === 'WEP') notes.push('WEP security is broken and easy to crack. Treat this as an open network.');
    notes.push('Joining a Wi-Fi network from a QR code is only as safe as the place it came from. Confirm the network name with staff.');
    return { kind: 'wifi', label: 'Wi-Fi join code', fields, notes };
  }

  if (lower.startsWith('begin:vcard')) {
    const fields: QrPayloadDetails['fields'] = [];
    for (const [k, label] of [['FN', 'Name'], ['ORG', 'Organisation'], ['TEL', 'Phone'], ['EMAIL', 'Email'], ['URL', 'Website']] as const) {
      const v = vcardField(p, k);
      if (v) fields.push({ label, value: clip(v) });
    }
    return { kind: 'vcard', label: 'Contact card', fields, notes: ['A contact card can claim any name. Confirm the number through an official channel before trusting it.'] };
  }

  if (PAYMENT_URI.test(p)) {
    const scheme = p.split(':')[0].toLowerCase();
    const fields: QrPayloadDetails['fields'] = [{ label: 'Payment type', value: scheme }];
    try {
      const u = new URL(p.replace(/^(\w+):(?!\/\/)/, '$1://'));
      const addr = (u.hostname + u.pathname).replace(/^\/+|\/+$/g, '');
      if (addr && scheme !== 'upi') fields.push({ label: 'Recipient', value: clip(addr) });
      const currency = u.searchParams.get('cu') ?? '';
      for (const [k, v] of u.searchParams) {
        if (['amount', 'am', 'value'].includes(k)) fields.push({ label: 'Amount', value: clip(`${currency} ${v}`.trim()) });
        else if (['pn', 'label', 'message', 'tn'].includes(k)) fields.push({ label: 'Note', value: clip(v) });
        else if (k === 'pa') fields.push({ label: 'Recipient', value: clip(v) });
      }
    } catch {
      /* show the scheme only */
    }
    return {
      kind: 'payment_uri',
      label: 'Direct payment request',
      fields,
      notes: ['Crypto and direct payments cannot be reversed. Confirm who you are paying through a channel you already trust before sending anything.'],
    };
  }

  if (/^tel:/i.test(p)) return { kind: 'phone', label: 'Phone number', fields: [{ label: 'Number', value: clip(p.slice(4)) }], notes: ['Scammers print numbers that pretend to be customer care. Use the number on the official website instead.'] };
  if (/^(sms|smsto):/i.test(p)) return { kind: 'sms', label: 'Pre-written text message', fields: [{ label: 'Content', value: clip(p.replace(/^(sms|smsto):/i, '')) }], notes: ['Read the message before sending: premium-rate numbers can charge your airtime.'] };
  if (/^(mailto:|matmsg:)/i.test(p)) return { kind: 'email', label: 'Email', fields: [{ label: 'Content', value: clip(p.replace(/^(mailto:|matmsg:)/i, '')) }], notes: [] };

  return { kind: 'text', label: 'Plain text', fields: [{ label: 'Text', value: clip(p) }], notes: [] };
}

export type QrVerdict =
  | 'no_known_threats'
  | 'suspicious_destination'
  | 'known_malicious'
  | 'redirect_needs_inspection'
  | 'unsupported_payload'
  | 'unable_to_verify';

export const QR_VERDICT_LABEL: Record<QrVerdict, string> = {
  no_known_threats: 'No known threats detected',
  suspicious_destination: 'Suspicious destination',
  known_malicious: 'Known malicious destination',
  redirect_needs_inspection: 'Redirect requires further inspection',
  unsupported_payload: 'Unsupported QR payload',
  unable_to_verify: 'Unable to verify',
};

/** Maps a finished analysis to the six plain-language QR verdicts. "No known threats" never means "safe". */
export function qrVerdict(r: Pick<UrlAnalysisReport, 'payloadType' | 'verificationStatus' | 'threatIntel' | 'redirectChain' | 'ssrfBlocked'>, kind?: QrPayloadKind): QrVerdict {
  if (r.threatIntel?.some((t) => t.status === 'malicious')) return 'known_malicious';
  if (r.payloadType === 'url') {
    if (r.verificationStatus === 'HIGH RISK' || r.verificationStatus === 'SUSPICIOUS') return 'suspicious_destination';
    const last = r.redirectChain?.[r.redirectChain.length - 1];
    if (last && last.statusCode >= 300 && last.statusCode < 400) return 'redirect_needs_inspection';
    if (r.ssrfBlocked || r.verificationStatus === 'ANALYSIS FAILED' || r.verificationStatus === 'UNVERIFIED') return 'unable_to_verify';
    return 'no_known_threats';
  }
  if (r.verificationStatus === 'HIGH RISK' || r.verificationStatus === 'SUSPICIOUS') return 'suspicious_destination';
  // Recognised, but nothing in it can be looked up.
  if (kind && kind !== 'text') return 'unable_to_verify';
  if (r.payloadType === 'other' || r.payloadType === 'text') return 'unsupported_payload';
  return 'unable_to_verify';
}
