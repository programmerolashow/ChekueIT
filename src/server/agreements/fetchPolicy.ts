/**
 * Fetches a public terms / privacy page for Agreement Intelligence.
 *
 * - Every hop (the first URL and each redirect) passes the SSRF gate:
 *   http(s) only, no localhost, private, link-local, metadata or reserved
 *   addresses, by name or by DNS answer.
 * - Redirects are followed by hand (at most 5), never automatically.
 * - 10 s for headers, 10 s for the body, 3 MB maximum.
 * - Nothing is executed. Sign-in pages, CAPTCHAs and blocked responses are
 *   reported, never worked around.
 */
import { validateUrlForSsrf } from '../ssrf.ts';
import { htmlToAgreementText } from './text.ts';

export const MAX_POLICY_BYTES = 3 * 1024 * 1024;
const MAX_HOPS = 5;
const TIMEOUT_MS = 10_000;

export type FetchPolicyResult =
  | { ok: true; finalUrl: string; title: string | null; text: string; notes: string[] }
  | { ok: false; code: string; message: string };

const fail = (code: string, message: string): FetchPolicyResult => ({ ok: false, code, message });

/** fetch is injectable for tests. */
export async function fetchAgreementUrl(rawUrl: string, fetchImpl: typeof fetch = fetch): Promise<FetchPolicyResult> {
  let current: string;
  try {
    const u = new URL(rawUrl.trim());
    if (u.username || u.password) return fail('url_credentials', 'Links that contain a username or password are not opened.');
    current = u.toString();
  } catch {
    return fail('url_invalid', 'Enter a full web address, starting with https://');
  }

  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const gate = await validateUrlForSsrf(current);
    if (!gate.safe) {
      // DNS gave no answer: the site doesn't exist (or DNS failed), which is not an SSRF block.
      if (!gate.resolvedIps.length && /no addresses|could not be looked up/i.test(gate.blockedReason ?? '')) {
        return fail('url_not_found', 'This website could not be found. Check the address for typos.');
      }
      return fail('url_blocked', 'ChekueIT only opens public websites. This address points to a private, local or restricted network, so it was not opened.');
    }

    const controller = new AbortController();
    const headerTimer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'ChekueIT-AgreementReader/1.0 (+https://chekueit.digital)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
          'Accept-Language': 'en',
        },
      });
    } catch {
      clearTimeout(headerTimer);
      return fail('url_unreachable', 'The website could not be reached or took too long to answer. Check the link, or copy the text and paste it instead.');
    }
    clearTimeout(headerTimer);

    if (res.status >= 300 && res.status < 400) {
      res.body?.cancel().catch(() => {});
      const location = res.headers.get('location');
      if (!location) return fail('url_redirect', 'The website sent a redirect without a destination.');
      try {
        current = new URL(location, current).toString();
      } catch {
        return fail('url_redirect', 'The website redirected to an invalid address.');
      }
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      res.body?.cancel().catch(() => {});
      return fail('url_restricted', 'This page needs a sign-in or blocks automated readers. ChekueIT does not get around access restrictions: copy the text and paste it instead.');
    }
    if (res.status === 404 || res.status === 410) {
      res.body?.cancel().catch(() => {});
      return fail('url_not_found', 'That page was not found (the website answered 404). Check the link.');
    }
    if (res.status === 429) {
      res.body?.cancel().catch(() => {});
      return fail('url_rate_limited', 'The website is limiting requests right now. Try again later, or paste the text instead.');
    }
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return fail('url_http_error', `The website answered with an error (HTTP ${res.status}). Try again later, or paste the text instead.`);
    }

    const type = (res.headers.get('content-type') || '').toLowerCase();
    const isHtml = type.includes('text/html') || type.includes('application/xhtml+xml');
    const isPlain = type.includes('text/plain');
    if (type.includes('application/pdf')) {
      res.body?.cancel().catch(() => {});
      return fail('url_pdf', 'This link opens a PDF. Download it, then use “Upload a file”.');
    }
    if (!isHtml && !isPlain) {
      res.body?.cancel().catch(() => {});
      return fail('url_unsupported', 'This link does not open a web page with readable text.');
    }
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > MAX_POLICY_BYTES) {
      res.body?.cancel().catch(() => {});
      return fail('url_too_large', 'This page is larger than 3 MB, so it was not read. Paste the agreement text instead.');
    }

    const body = await readCapped(res, controller);
    if (body === null) return fail('url_unreachable', 'The page took too long to load. Try again, or paste the text instead.');
    if (body.overflow) return fail('url_too_large', 'This page is larger than 3 MB, so it was not read. Paste the agreement text instead.');

    const notes: string[] = [];
    if (isPlain) {
      return { ok: true, finalUrl: current, title: null, text: body.text, notes };
    }
    const ex = htmlToAgreementText(body.text);
    if (ex.looksLikeChallenge && ex.text.length < 3000) {
      return fail('url_challenge', 'This website asked for a human check (CAPTCHA) before showing the page. ChekueIT does not get around it: open the page yourself, copy the text and paste it instead.');
    }
    if (ex.hasPasswordField && ex.text.length < 3000) {
      return fail('url_login', 'This link opens a sign-in page, not the agreement. Paste the agreement text instead.');
    }
    if (ex.text.length < 400) {
      return fail('url_no_text', 'No agreement text was found on this page. It may load its text with JavaScript. Copy the text from your browser and paste it instead.');
    }
    if (ex.removedChrome) notes.push('Menus, headers, footers and forms on the web page were left out.');
    if (current !== rawUrl.trim() && hop > 0) notes.push(`The link redirected to ${new URL(current).hostname}.`);
    return { ok: true, finalUrl: current, title: ex.title, text: ex.text, notes };
  }
  return fail('url_redirect', 'The link redirected too many times, so it was not followed.');
}

async function readCapped(res: Response, controller: AbortController): Promise<{ text: string; overflow: boolean } | null> {
  const reader = res.body?.getReader();
  if (!reader) return { text: '', overflow: false };
  const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });
  const bodyTimer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let text = '';
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      total += value.byteLength;
      if (total > MAX_POLICY_BYTES) {
        reader.cancel().catch(() => {});
        return { text: '', overflow: true };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { text, overflow: false };
  } catch {
    return null;
  } finally {
    clearTimeout(bodyTimer);
  }
}
