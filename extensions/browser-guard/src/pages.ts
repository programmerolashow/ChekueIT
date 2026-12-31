/**
 * Reading open pages: on request, or on every page after the person allowed it.
 * The page is read by `collect` inside the page and judged here. Nothing is sent.
 */
import jsQR from 'jsqr'; // Chrome refuses import() in a service worker
import type { DownloadRules } from '../../../src/server/downloadSignals.ts';
import type { PageRules } from '../../../src/server/pageSignals.ts';
import { publicHost } from '../../../src/shared/browserGuard.ts';
import { api, ApiError } from './api.ts';
import { collect } from './collect.ts';
import { candidateHashes, isPrivatePage, judgePage, readLink, type KnownBrand } from './shared.ts';
import { saveSession, session, type PageQr, type PageState } from './state.ts';

export const EVERY_WEBSITE = { origins: ['http://*/*', 'https://*/*'] };
export const pageKey = (tabId: number) => `page:${tabId}`;
const RULES_MAX_AGE = 6 * 3600_000;

/** The rules are part of full protection: the server refuses them to other accounts, and without them no page is read. */
interface GuardRules { rules: PageRules; downloads: DownloadRules }
export const pageRules = async (): Promise<PageRules> => (await guardRules()).rules;
export async function guardRules(): Promise<GuardRules> {
  const known = await session<{ at: number; data: GuardRules }>('guardRules');
  if (known && Date.now() - known.at < RULES_MAX_AGE) return known.data;
  try {
    const data = await api<GuardRules>('/page-rules');
    await saveSession('guardRules', { at: Date.now(), data });
    return data;
  } catch (e) {
    if (known && !(e instanceof ApiError && e.status < 500 && e.status > 0)) return known.data; // no answer: yesterday's rules still help
    await chrome.storage.session.remove('guardRules');
    throw e;
  }
}

function readPictures(list: Array<{ w: number; h: number; grey: string }>, brands: KnownBrand[], confirmed: (url: string) => boolean): PageQr[] {
  if (!list.length) return [];
  const out = new Map<string, PageQr>();
  for (const p of list) {
    const grey = atob(p.grey);
    if (grey.length !== p.w * p.h) continue;
    const rgba = new Uint8ClampedArray(grey.length * 4);
    for (let i = 0; i < grey.length; i++) {
      const v = grey.charCodeAt(i);
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    const payload = jsQR(rgba, p.w, p.h)?.data?.trim();
    if (!payload || out.has(payload)) continue;
    const r = /^https?:\/\//i.test(payload) ? readLink(payload, brands) : null;
    const sure = !!r?.ok && confirmed(r.url);
    out.set(payload, {
      payload: payload.slice(0, 4096), host: r?.ok ? r.shownHost : null, confirmed: sure,
      reason: sure ? 'ChekueIT moderators confirmed reports about this address as a scam.' : r?.ok && r.signals[0]?.weight === 'warning' ? r.signals[0].text : null,
    });
  }
  return [...out.values()];
}

/** Reads and judges the page in a tab. The result stays in memory. */
export async function readPage(tabId: number, brands: KnownBrand[], hashes: Set<string>): Promise<PageState | null> {
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url;
  // Without permission for this website Chrome hides its address too.
  const save = async (s: Omit<PageState, 'at'>) => {
    const now = await chrome.tabs.get(tabId).catch(() => null);
    if (!now || (now.url && url && publicHost(now.url) !== publicHost(url))) return null; // the person has moved on
    const state: PageState = { ...s, at: Date.now() };
    await saveSession(pageKey(tabId), state);
    return state;
  };
  if (!url) return save({ url: '', status: 'needs_access' });
  const host = publicHost(url);
  if (!host) return save({ url, status: 'cannot' });
  const r = await pageRules();
  if (isPrivatePage(host, r)) return save({ url, status: 'private' });
  let digest;
  try {
    const [done] = await chrome.scripting.executeScript({ target: { tabId }, func: collect, args: [r.phrases] });
    digest = done?.result;
  } catch (e) {
    return save({ url, status: /permission|cannot access contents/i.test(String(e)) ? 'needs_access' : 'cannot' });
  }
  if (!digest) return save({ url, status: 'cannot' });
  const confirmed = (u: string) => candidateHashes(u).some((h) => hashes.has(h));
  const result = judgePage(digest, url, r, brands, confirmed);
  const qr = readPictures(digest.pictures, brands, confirmed);
  const bad = qr.find((q) => q.confirmed);
  if (bad) {
    result.findings.unshift({ code: 'scam_link', weight: 'warning', text: `A QR code on this page leads to ${bad.host}, which ChekueIT moderators confirmed as a scam.` });
    result.level = 'caution';
  }
  return save({ url, status: 'read', result, qr, unreadPictures: digest.unreadPictures });
}
