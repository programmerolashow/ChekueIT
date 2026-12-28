/**
 * Finds web addresses in ordinary text, in any country's domain, using the
 * public suffix list. An address is taken whole or not at all: reading
 * "paypal.com.verify-user.fr" as "paypal.com" would check the wrong website.
 */
import { parse } from 'tldts';

const CANDIDATE = /https?:\/\/[^\s<>"'“”«»]+|(?<![\p{L}\p{N}@_.-])[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_-]*)(?:\.[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*)+(?::\d{2,5}(?!\d))?(?:[/?#][^\s<>"'“”«»]*)?/giu;
const TRAILING = /[).,;:!?\]}*’…،؛؟。、！？]+$/u;
/** Country endings that are far more often a file name when written alone, e.g. "readme.md". */
const FILE_ENDING = new Set(['md', 'py', 'rs', 'sh', 'zip']);

export interface FoundAddress { text: string; index: number }

const listed = (host: string) => {
  const p = parse(host, { allowPrivateDomains: false });
  return p.isIcann === true && !!p.domain;
};

function bareAddress(text: string): string | null {
  const m = /^([^:/?#]+)(.*)$/su.exec(text)!;
  let [, host, rest] = m;
  const labels = host.split('.');
  const last = labels[labels.length - 1];
  if (!listed(host)) {
    if (rest) return null;
    // "…at gtbank.com.Please reply": the next sentence was glued on.
    if (labels.length > 2 && /^\p{Lu}/u.test(last)) host = labels.slice(0, -1).join('.');
    // "paypal.comで": a word in another script was glued on.
    else host = host.replace(/(\.[a-z]{2,})[^\x00-\x7f]+$/i, '$1');
    return host !== text && listed(host) ? host : null;
  }
  if (!rest && labels.length === 2) {
    // "I paid.So he left" is two sentences, not a Somali website.
    if (/^\p{Lu}\p{Ll}$/u.test(last)) return null;
    if (FILE_ENDING.has(last.toLowerCase())) return null;
  }
  return host + rest;
}

export function findAddresses(text: string): FoundAddress[] {
  const out: FoundAddress[] = [];
  for (const m of text.matchAll(CANDIDATE)) {
    const trimmed = m[0].replace(TRAILING, '');
    if (!trimmed) continue;
    const address = /^https?:\/\//i.test(trimmed) ? (trimmed.length > 8 ? trimmed : null) : bareAddress(trimmed);
    if (address) out.push({ text: address, index: m.index });
  }
  return out;
}

/** True when `address` stands on its own in `text`, not as the start of a longer host name. */
export function mentions(text: string, address: string): boolean {
  const hay = text.toLowerCase();
  const needle = address.toLowerCase().replace(/\/$/, '');
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const before = hay.slice(0, i);
    const after = hay.slice(i + needle.length);
    if (!/[\p{L}\p{N}_-]$/u.test(before) && !/^(?:[\p{L}\p{N}_-]|\.[\p{L}\p{N}])/u.test(after)) return true;
  }
  return false;
}
