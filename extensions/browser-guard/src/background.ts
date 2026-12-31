/**
 * ChekueIT Browser Guard: service worker.
 *
 * - On this device, for every connected account: page addresses are compared with
 *   the list of confirmed scams and with well-known names, and links typed after
 *   "chekueit" in the address bar are read for warning signs. Nothing is sent.
 * - Automatic website checks, on plans with full protection and only after the
 *   person turns them on: the NAME of a
 *   website (never the page, its text or what is typed) goes to ChekueIT once.
 * - Reading pages for warning signs (pages.ts), on the same plans: when asked, or on
 *   every page once the person allows it. The page stays on this device.
 * - Links under the pointer (hover.ts): judged here from what this device already knows.
 * - Downloads (downloads.ts): the name and origin are judged here. Files are never read.
 * - Everything else is sent only when the person asks for it.
 */
import { bareUrl, publicHost, type SiteScan } from '../../../src/shared/browserGuard.ts';
import { api, ApiError, forget, loadAccount } from './api.ts';
import { BROWSER, EMPTY_TAB, inFirefox, openPanel } from './browser.ts';
import { SERVER } from './config.ts';
import { decide, watchDownloads } from './downloads.ts';
import { EVERY_WEBSITE, pageKey, pageRules, readPage } from './pages.ts';
import type { HoverAnswer, HoverQuestion } from './hover.ts';
import { candidateHashes, isKnownOfficial, isPrivatePage, lookalikeFor, shownElsewhere, readLink, registrableOf, type KnownBrand, type LinkReading } from './shared.ts';
import {
  accessOf, addEvent, getSettings, isOn, local, saveLocal, saveSession, session,
  type Access, type Blocklist, type CheckJob, type Link, type PageState, type Settings, type SiteView, type TabState, type Task,
} from './state.ts';

const ACCOUNT_MAX_AGE = 15 * 60_000;
const LIST_MAX_AGE = 30 * 60_000;

// Only the extension's own pages may read what is stored.
void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

/** One request at a time for the same thing. */
const running = new Map<string, Promise<unknown>>();
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const now = running.get(key) as Promise<T> | undefined;
  if (now) return now;
  const p = fn().finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

/* -------------------------------------------------------- Account and list */

async function accessNow(): Promise<Access> {
  const { auth, snapshot } = await local('auth', 'snapshot');
  const access = accessOf(auth, snapshot);
  if (auth && (!snapshot || Date.now() - snapshot.at > ACCOUNT_MAX_AGE)) {
    const p = once('account', loadAccount).then((a): Access => (a.access.allowed ? 'active' : 'basic'), (): Access => 'unconfirmed');
    if (access === 'unconfirmed') return p; // nothing known yet, so wait for the answer
  }
  return access;
}

let list: { data: Blocklist; set: Set<string> } | null = null;
async function blocklist(force = false): Promise<typeof list> {
  if (!list) {
    const { blocklist: saved } = await local('blocklist');
    if (saved) list = { data: saved, set: new Set(saved.hashes) };
  }
  if (force || !list || Date.now() - list.data.fetchedAt > LIST_MAX_AGE) {
    const fresh = once('list', async () => {
      const d = await api<{ hashes: string[]; brands: KnownBrand[] }>('/blocklist');
      const data: Blocklist = { fetchedAt: Date.now(), hashes: d.hashes ?? [], brands: d.brands ?? [] };
      await saveLocal({ blocklist: data });
      list = { data, set: new Set(data.hashes) };
    }).catch(() => undefined);
    if (!list) await fresh; // an older list still protects while a new one loads
  }
  return list;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.blocklist && !changes.blocklist.newValue) list = null;
  if (changes.snapshot || changes.settings || changes.auth || changes.consentAt) void once('look', syncLook);
  if (changes.snapshot || changes.settings || changes.auth) void once('hover', syncHover);
});

/** Right-click entries and the toolbar mark follow the account and the settings. */
async function syncLook(): Promise<void> {
  const { auth, snapshot, consentAt } = await local('auth', 'snapshot', 'consentAt');
  const access = accessOf(auth, snapshot);
  await chrome.action.setBadgeText({ text: isOn(access) && !consentAt ? '1' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#0b6b57' });
  await chrome.contextMenus.removeAll();
  if (!isOn(access) || !(await getSettings()).contextMenu) return;
  const web = ['http://*/*', 'https://*/*'];
  const add = (o: chrome.contextMenus.CreateProperties) => chrome.contextMenus.create({ documentUrlPatterns: web, ...o }, () => void chrome.runtime.lastError);
  add({ id: 'link', title: 'Verify with ChekueIT', contexts: ['link'], targetUrlPatterns: web });
  add({ id: 'text', title: 'Check selected text with ChekueIT', contexts: ['selection'] });
  if (access === 'active') add({ id: 'image', title: 'Check QR codes on this screen with ChekueIT', contexts: ['image'] });
  add({ id: 'page', title: 'Verify this website with ChekueIT', contexts: ['page'] });
}

/* ------------------------------------------------- Links under the pointer */

/** hover.js runs on pages only with full protection, the setting and Chrome's permission, and never on mail or chat websites. */
async function syncHover(): Promise<void> {
  const { auth, snapshot } = await local('auth', 'snapshot');
  const want = accessOf(auth, snapshot) === 'active' && (await getSettings()).linkHover && (await chrome.permissions.contains(EVERY_WEBSITE));
  const have = (await chrome.scripting.getRegisteredContentScripts({ ids: ['hover'] })).length > 0;
  if (!want) return have ? chrome.scripting.unregisterContentScripts({ ids: ['hover'] }) : undefined;
  if (have) return;
  const r = await pageRules().catch(() => null); // refused without full protection
  if (r) await chrome.scripting.registerContentScripts([{ id: 'hover', js: ['hover.js'], matches: EVERY_WEBSITE.origins, excludeMatches: r.privateHosts.flatMap((h) => [`*://${h}/*`, `*://*.${h}/*`]), runAt: 'document_idle' }]);
}
const downloads = () => watchDownloads(async () => (await accessNow()) === 'active', async () => {
  const l = await blocklist();
  return { brands: l?.data.brands ?? [], hashes: l?.set ?? new Set() };
});
downloads();
chrome.permissions.onAdded.addListener(() => {
  downloads();
  void once('hover', syncHover);
});
chrome.permissions.onRemoved.addListener(() => void once('hover', syncHover));

/** Only what is already on this device: the confirmed scams, the known names, and checks done since Chrome opened. */
async function hovered(q: HoverQuestion, tab: chrome.tabs.Tab, pageUrl: string): Promise<HoverAnswer | null> {
  const page = publicHost(pageUrl);
  const host = publicHost(q.url);
  if (!host || tab.incognito || q.url.length > 2048 || (await accessNow()) !== 'active') return null;
  const s = await getSettings();
  if (!s.linkHover || (page && (s.pausedSites.includes(page) || isPrivatePage(page, await pageRules())))) return null;
  const l = await blocklist();
  const known = await deviceView(q.url, host);
  if (known.level === 'danger') return { level: 'danger', host, text: known.reasons[0]!, official: null };
  if (isKnownOfficial(host, l?.data.brands ?? [])) {
    const shown = shownElsewhere(q.text, q.url, host);
    return shown ? { level: 'caution', host, text: `The link says ${shown}, but opens ${host}.`, official: null } : null;
  }
  const scan = await session<SiteScan>(`site:${host}`);
  if (scan?.level === 'danger') return { level: 'danger', host, text: scan.reasons[0] ?? 'ChekueIT found this website dangerous.', official: scan.lookalike?.officialDomains[0] ?? null };
  const r = readLink(q.url, l?.data.brands ?? []);
  if (!r.ok) return null;
  const shown = shownElsewhere(q.text, q.url, host);
  const sign = r.signals.find((x) => x.weight === 'warning')?.text;
  const text = sign ?? (shown ? `The link says ${shown}, but opens ${host}.` : scan?.level === 'caution' ? scan.reasons[0] : undefined);
  return text ? { level: 'caution', host: r.shownHost, text, official: r.lookalike?.officialDomains[0] ?? null } : null;
}

/* -------------------------------------------------------------- Websites */

const tabKey = (id: number) => `tab:${id}`;
const LEAD = { danger: ['!', '#9c1c38'], caution: ['?', '#b54708'] } as const;

async function show(tabId: number, view: SiteView): Promise<void> {
  const page = view.level === 'danger' ? undefined : await session<PageState>(pageKey(tabId));
  const level = view.level === 'danger' || view.level === 'caution' ? view.level : page?.result?.level === 'caution' ? 'caution' : null;
  const mark = level && LEAD[level];
  // null hands the tab back to the general mark.
  await chrome.action.setBadgeText({ tabId, text: mark ? mark[0] : null as unknown as string }).catch(() => {});
  if (mark) await chrome.action.setBadgeBackgroundColor({ tabId, color: mark[1] }).catch(() => {});
  const title = level === 'danger' ? `ChekueIT: do not trust ${view.host}` : level === 'caution' ? `ChekueIT: be careful on ${view.host}` : 'ChekueIT Browser Guard';
  await chrome.action.setTitle({ tabId, title }).catch(() => {});
}

const allowed = async (host: string) => ((await session<string[]>('allow')) ?? []).includes(host);

/** What this device already knows about an address. */
async function deviceView(url: string, host: string): Promise<SiteView> {
  const l = await blocklist();
  if (l && candidateHashes(url).some((h) => l.set.has(h))) {
    return { host, level: 'danger', reasons: ['ChekueIT moderators confirmed reports about this address as a scam.'], confirmed: true };
  }
  const like = lookalikeFor(url, l?.data.brands ?? []);
  if (like) {
    const reasons = [like.evidence, 'A similar name is a warning sign, not proof.'];
    return {
      host, level: 'caution', reasons,
      scan: { host, level: 'caution', score: like.strength === 'high' ? 60 : 50, reasons, sources: [], domainAgeDays: null, registrar: null, lookalike: { brand: like.brand, officialDomains: like.officialDomains, evidence: like.evidence }, googleAdvisory: false, checkedAtIso: new Date().toISOString() },
    };
  }
  return { host, level: 'unchecked', reasons: [] };
}

/** The shared quick check for a website's name. Remembered in memory until Chrome closes, 6 hours at most. */
async function siteScan(host: string): Promise<SiteScan> {
  const key = `site:${host}`;
  const known = await session<SiteScan>(key);
  if (known && Date.now() - Date.parse(known.checkedAtIso) < (known.level === 'unknown' ? 10 * 60_000 : 6 * 3600_000)) return known;
  const wait = await session<{ until: number; why: string }>('scanWait');
  if (wait && Date.now() < wait.until) throw new ApiError(wait.why, 429, 'site_checks_used');
  return once(key, async () => {
    try {
      const { scan } = await api<{ scan: SiteScan }>('/scan', { method: 'POST', body: { host } });
      await saveSession(key, scan);
      return scan;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'site_checks_used') await saveSession('scanWait', { until: Date.now() + 3600_000, why: e.message });
      throw e;
    }
  });
}

const tabState = (id: number) => session<TabState>(tabKey(id));

/** The website a tab shows and the one before it, noted as they open, so the way back is known even when someone moves on quickly. */
const opened = new Map<number, { now: string; before?: string }>();

/** Replaces the page with the warning. The page reads the details from memory, not from its address. */
async function stop(tabId: number, url: string, view: SiteView, before: TabState | undefined): Promise<void> {
  const o = opened.get(tabId);
  // A page that turned out to be bad is not a way back.
  if (o?.now === url) {
    if (o.before) opened.set(tabId, { now: o.before });
    else opened.delete(tabId);
  }
  const last = opened.get(tabId)?.now;
  const safeUrl = last && last !== url ? last : before && !before.stopped && before.view.level !== 'danger' && before.url !== url ? before.url : before?.safeUrl ?? null;
  await saveSession(tabKey(tabId), { url, view, safeUrl, stopped: true } satisfies TabState);
  await show(tabId, view);
  await addEvent({ at: Date.now(), host: view.host, kind: view.level === 'danger' ? 'stopped' : 'paused', reason: view.reasons[0] ?? '' });
  await chrome.tabs.update(tabId, { url: chrome.runtime.getURL('guard.html') });
}

/** Settings that may switch a warning off never apply to confirmed scams. */
async function mustStop(view: SiteView, s: Settings, full: boolean): Promise<boolean> {
  if (view.confirmed) return true;
  if (s.pausedSites.includes(view.host) || (await allowed(view.host))) return false;
  if (view.level === 'danger') return s.phishingWarnings;
  // Only for people who asked for this: an honest name can look like a known one.
  return full && s.askLookalikes && view.level === 'caution' && !!view.scan?.lookalike;
}

/** Counts the navigations of each tab, so a slow answer about the last page never replaces what is known about this one. */
const turns = new Map<number, number>();
/** The same for pages that opened: the browser may say that the next page is starting before it says that the last one opened. */
const landed = new Map<number, number>();
const placeOf = (tabId: number) => `${turns.get(tabId)}/${landed.get(tabId)}`;

async function look(tabId: number, url: string, redirectedFrom?: string): Promise<SiteView> {
  const place = placeOf(tabId);
  const moved = () => placeOf(tabId) !== place;
  const before = await tabState(tabId);
  const host = publicHost(url) ?? '';
  const keep = async (view: SiteView) => {
    if (moved()) return view;
    const safeUrl = before && !before.stopped && before.view.level !== 'danger' ? before.url : before?.safeUrl ?? null;
    await saveSession(tabKey(tabId), { url, view, safeUrl } satisfies TabState);
    await show(tabId, view);
    return view;
  };
  if (!host || !/^https?:/i.test(url)) return keep({ host: '', level: 'not_web', reasons: [] });
  const access = await accessNow();
  if (!isOn(access)) return keep({ host, level: 'off', reasons: [] });
  const settings = await getSettings();

  const l = await blocklist();
  const first = await deviceView(url, host);
  if (settings.pausedSites.includes(host) && !first.confirmed) return keep({ host, level: 'paused', reasons: [] });
  /** Being sent to a website with warning signs is part of the warning. */
  const complete = (v: SiteView): SiteView => ({
    ...v, redirectedFrom,
    reasons: redirectedFrom && settings.redirectWarnings && (v.level === 'danger' || v.level === 'caution') ? [`You started at ${redirectedFrom} and were sent to ${host}.`, ...v.reasons] : v.reasons,
  });
  let view = complete(first);
  const official = isKnownOfficial(host, l?.data.brands ?? []) || new URL(SERVER).hostname === host;
  if (first.level !== 'danger') {
    if (official) view = { ...view, level: 'none' };
    else if (access === 'active' && settings.siteChecks && !(await chrome.tabs.get(tabId).then((t) => t.incognito, () => true))) {
      await keep(first.level === 'caution' ? view : { ...view, level: 'checking' });
      try {
        const scan = await siteScan(host);
        view = complete({ host, level: scan.level, reasons: scan.reasons, scan, confirmed: scan.confirmed });
      } catch (e) {
        // The plan ended meanwhile: the basics go on. Otherwise no answer is never good news: say that it was not checked.
        if (!(e instanceof ApiError && e.code === 'subscription_required')) view = { ...view, level: first.level === 'caution' ? 'caution' : 'unknown', problem: e instanceof Error ? e.message : 'This website could not be checked.' };
      }
      const now = await tabState(tabId);
      if (moved() || !now || publicHost(now.url) !== host) return view; // the person has moved on
      url = now.url;
    }
  }
  const risky = view.level === 'danger' || view.level === 'caution';
  if ((view.confirmed || !official) && (await mustStop(view, settings, access === 'active'))) {
    if (moved()) return view;
    await stop(tabId, url, view, before);
    return view;
  }
  if (risky && !(await allowed(host))) {
    await addEvent({ at: Date.now(), host, kind: 'warned', reason: view.reasons[0] ?? '' });
    if (settings.notifications && (settings.phishingWarnings || (redirectedFrom && settings.redirectWarnings))) {
      chrome.notifications?.create(`site:${host}`, { type: 'basic', iconUrl: 'icons/icon-128.png', title: `Be careful on ${host}`, message: (view.reasons[0] ?? 'This website has warning signs.').slice(0, 220) });
    }
  }
  return keep(view);
}

/* ------------------------------------------------------ What the page shows */

async function checkPage(tabId: number): Promise<PageState | null> {
  const l = await blocklist();
  const state = await readPage(tabId, l?.data.brands ?? [], l?.set ?? new Set());
  const site = await tabState(tabId);
  if (!state || !site) return state;
  await show(tabId, site.view);
  const host = site.view.host;
  if (state.result?.level === 'caution' && site.view.level !== 'danger' && !(await allowed(host))) {
    const reason = state.result.findings[0]!.text;
    await addEvent({ at: Date.now(), host, kind: 'warned', reason });
    if ((await getSettings()).notifications) chrome.notifications?.create(`site:${host}`, { type: 'basic', iconUrl: 'icons/icon-128.png', title: `Be careful on ${host}`, message: reason.slice(0, 220) });
  }
  return state;
}
/** After a page has loaded: only with full protection, the setting, Chrome's permission, and never in incognito. */
async function autoPage(tabId: number, url: string): Promise<void> {
  const host = publicHost(url);
  if (!host || (await accessNow()) !== 'active') return;
  const s = await getSettings();
  if (!s.pageChecks || s.pausedSites.includes(host) || new URL(SERVER).hostname === host) return;
  const l = await blocklist();
  if (isKnownOfficial(host, l?.data.brands ?? [])) return;
  if (!(await chrome.permissions.contains(EVERY_WEBSITE)) || (await chrome.tabs.get(tabId).then((t) => t.incognito, () => true))) return;
  await checkPage(tabId).catch(() => undefined); // without an answer nothing is said about the page
}
const later = new Map<number, ReturnType<typeof setTimeout>>();
/** Many pages finish drawing just after they load. */
function pageSoon(tabId: number, url: string): void {
  clearTimeout(later.get(tabId));
  later.set(tabId, setTimeout(() => {
    later.delete(tabId);
    void autoPage(tabId, url);
  }, 900));
}
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId === 0 && /^https?:/i.test(d.url)) pageSoon(d.tabId, d.url);
});

/** Where each tab's navigations began, oldest first, to notice being sent somewhere else. */
const began = new Map<number, string[]>();
/** The start that belongs to a page that opened. Null when it is not certain: naming the wrong website would mislead. */
function startOf(tabId: number, url: string, redirected: boolean): string | null {
  const starts = began.get(tabId) ?? [];
  if (redirected) {
    const first = starts.shift();
    return first && !starts.length ? first : null;
  }
  starts.splice(0, starts.indexOf(url) + 1);
  return null;
}
chrome.webNavigation.onErrorOccurred.addListener((d) => {
  if (d.frameId !== 0) return;
  const starts = began.get(d.tabId) ?? [];
  const i = starts.indexOf(d.url);
  if (i >= 0) starts.splice(i, 1);
  else if (starts.length === 1) starts.pop(); // it failed after being sent on
});

chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
  if (d.frameId !== 0) return;
  turns.set(d.tabId, (turns.get(d.tabId) ?? 0) + 1);
  if (!/^https?:/i.test(d.url)) return;
  const turn = turns.get(d.tabId);
  began.set(d.tabId, [...(began.get(d.tabId) ?? []).slice(-9), d.url]);
  const host = publicHost(d.url);
  const access = await accessNow();
  if (!host || !isOn(access)) return;
  const l = await blocklist();
  const view = await deviceView(d.url, host);
  if (!view.confirmed && isKnownOfficial(host, l?.data.brands ?? [])) return;
  if ((await mustStop(view, await getSettings(), access === 'active')) && turns.get(d.tabId) === turn) await stop(d.tabId, d.url, view, await tabState(d.tabId));
});

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return;
  landed.set(d.tabId, (landed.get(d.tabId) ?? 0) + 1);
  const place = placeOf(d.tabId);
  if (/^https?:/i.test(d.url)) opened.set(d.tabId, { now: d.url, before: opened.get(d.tabId)?.now });
  clearTimeout(later.get(d.tabId));
  const q = d.transitionQualifiers as string[];
  const start = startOf(d.tabId, d.url, q.includes('server_redirect')) ?? undefined; // before any waiting: the next page may already be starting
  await chrome.storage.session.remove(pageKey(d.tabId));
  if (d.url.startsWith(chrome.runtime.getURL(''))) return; // our warning page keeps the state it shows
  let from = start;
  if (q.includes('client_redirect')) from = (await tabState(d.tabId))?.url ?? from;
  const a = from && publicHost(from);
  const b = publicHost(d.url);
  if (placeOf(d.tabId) === place) await look(d.tabId, d.url, a && b && registrableOf(a) !== registrableOf(b) ? a : undefined);
});

chrome.webNavigation.onHistoryStateUpdated.addListener(async (d) => {
  if (d.frameId !== 0) return;
  const s = await tabState(d.tabId);
  if (s && publicHost(s.url) === publicHost(d.url)) await saveSession(tabKey(d.tabId), { ...s, url: d.url });
  // A new view of the same website, drawn without loading a page.
  if (/^https?:/i.test(d.url)) pageSoon(d.tabId, d.url);
});
chrome.tabs.onRemoved.addListener((id) => {
  began.delete(id);
  turns.delete(id);
  landed.delete(id);
  opened.delete(id);
  clearTimeout(later.get(id));
  void chrome.storage.session.remove([tabKey(id), pageKey(id)]);
});

/** Where "Back to safety" last sent each tab. */
const sentBack = new Map<number, { url: string; at: number }>();
/** The last good page, unless it is what led here again or has turned out to be dangerous. */
async function safePlace(tabId: number): Promise<string> {
  const blank = EMPTY_TAB;
  const url = (await tabState(tabId))?.safeUrl;
  const host = url && /^https?:/i.test(url) ? publicHost(url) : null;
  if (!url || !host) return blank;
  const last = sentBack.get(tabId);
  if (last?.url === url && Date.now() - last.at < 60_000) return blank;
  if ((await deviceView(url, host)).level === 'danger' || (await session<SiteScan>(`site:${host}`))?.level === 'danger') return blank;
  sentBack.set(tabId, { url, at: Date.now() });
  return url;
}
chrome.tabs.onRemoved.addListener((id) => void sentBack.delete(id));

/* -------------------------------------------------------------- Connecting */

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'a computer';
  return `${BROWSER} on ${os}`;
}

async function startLink(): Promise<void> {
  const d = await api<{ userCode: string; pollSecret: string; verifyUrl: string; expiresInSec: number }>('/link/start', { method: 'POST', body: { deviceName: deviceName() }, anonymous: true });
  if (!d.verifyUrl.startsWith(`${SERVER}/`)) throw new Error('ChekueIT gave an address that is not its own.');
  await saveSession('link', { userCode: d.userCode, pollSecret: d.pollSecret, verifyUrl: d.verifyUrl, expiresAt: Date.now() + d.expiresInSec * 1000 } satisfies Link);
  await chrome.tabs.create({ url: d.verifyUrl });
}

/**
 * After approval, ChekueIT puts a one-time secret in the address of the tab where
 * it happened. Only an extension in that same browser can read it, so approving a
 * code sent by someone else never connects their browser.
 */
async function finishLink(confirm: string): Promise<void> {
  const link = await session<Link>('link');
  if (!link || Date.now() > link.expiresAt) return;
  try {
    const r = await api<{ status: string; token?: string }>('/link/poll', { method: 'POST', body: { pollSecret: link.pollSecret, confirm }, anonymous: true });
    if (r.status !== 'approved' || !r.token || !/^chkx_[a-f0-9]{64}$/.test(r.token)) {
      if (r.status === 'expired') await saveSession('link', { ...link, expiresAt: 0 });
      return;
    }
    await forget();
    await saveLocal({ auth: { token: r.token } });
    await chrome.storage.session.remove('link');
    await loadAccount();
    await blocklist(true);
  } catch (e) {
    await saveSession('link', { ...link, error: e instanceof Error ? e.message : 'The browser could not be connected.' });
  }
}
chrome.tabs.onUpdated.addListener((_id, change) => {
  if (!change.url?.startsWith(`${SERVER}/`)) return;
  const secret = /#\/extension\?linked=([a-f0-9]{64})$/.exec(change.url)?.[1];
  if (secret) void once('link', () => finishLink(secret));
});

/* ------------------------------------------- Checking a link on its own page */

export interface LinkView {
  reading: LinkReading;
  /** On the list of scams ChekueIT moderators confirmed. */
  confirmed: boolean;
}
/** What this device can say about a link. Nothing is sent. */
async function viewLink(text: string): Promise<LinkView> {
  const l = isOn(await accessNow()) ? await blocklist() : null;
  const reading = readLink(text, l?.data.brands ?? []);
  return { reading, confirmed: reading.ok && !!l && candidateHashes(reading.url).some((h) => l.set.has(h)) };
}

const KEPT_CHECKS = 15;
/** The link travels through memory, not through the page's address, so no website can start a check. */
async function openCheck(text: string, where: 'here' | 'tab' | 'behind' = 'tab'): Promise<void> {
  const all = Object.entries(await chrome.storage.session.get(null)).filter(([k]) => k.startsWith('check:')) as Array<[string, CheckJob]>;
  const old = all.sort((a, b) => b[1].at - a[1].at).slice(KEPT_CHECKS - 1).map(([k]) => k);
  if (old.length) await chrome.storage.session.remove(old);
  const id = crypto.randomUUID();
  await saveSession(`check:${id}`, { text: text.slice(0, 2100), at: Date.now() } satisfies CheckJob);
  const url = chrome.runtime.getURL(`check.html#${id}`);
  if (where === 'here') await chrome.tabs.update({ url });
  else await chrome.tabs.create({ url, active: where === 'tab' });
}

/* ------------------------------------------------- "chekueit" in the address bar */

/** Suggestions are XML (plain text in Firefox): what a person pastes must never become part of it. */
const clean = (t: string) => t.replace(/[^\x20-\x7E\u00A0-\uD7FF\uE000-\uFFFD]/g, '');
const xml = (t: string) => (inFirefox ? clean(t) : clean(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'));
const styled = (t: string) => (inFirefox ? t.replace(/<\/?(url|dim)>/g, '') : t);
const THIS_PAGE = 'this website';
async function currentWebsite(): Promise<string | null> {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const s = t?.id === undefined ? undefined : await tabState(t.id);
  return s && publicHost(s.url) ? s.url : null;
}
let typing = 0;
chrome.omnibox.onInputStarted.addListener(() => chrome.omnibox.setDefaultSuggestion({ description: 'Paste a link to check it with ChekueIT' }));
chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const turn = ++typing;
  const typed = text.trim().toLowerCase();
  const { reading: r, confirmed } = await viewLink(text);
  const here = typed.length < 3 || THIS_PAGE.startsWith(typed) ? await currentWebsite() : null;
  if (turn !== typing) return; // an answer for older text
  const more: chrome.omnibox.SuggestResult[] = [];
  let first = 'Paste a link to check it with ChekueIT';
  if (r.ok) {
    first = `Check <url>${xml(r.shownHost)}</url> with ChekueIT`;
    const sign = confirmed ? 'Confirmed scam' : r.lookalike ? `Looks like ${r.lookalike.brand}, but is not its website` : r.signals.find((x) => x.weight === 'warning')?.text;
    if (sign) first += ` <dim>- ${xml(sign)}</dim>`;
    const official = r.lookalike?.officialDomains[0];
    if (official) more.push({ content: official, description: `Check ${xml(r.lookalike!.brand)}'s official website instead: <url>${xml(official)}</url>` });
  } else if (typed && r.reason !== 'empty' && !here) first = xml(r.message);
  if (here && typed !== THIS_PAGE) more.push({ content: THIS_PAGE, description: `Check the website in this tab: <url>${xml(publicHost(here)!)}</url>` });
  chrome.omnibox.setDefaultSuggestion({ description: styled(first) });
  suggest(more.map((m) => ({ ...m, description: styled(m.description) })));
});
chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  const where = disposition === 'currentTab' ? 'here' : disposition === 'newBackgroundTab' ? 'behind' : 'tab';
  const here = text.trim().toLowerCase() === THIS_PAGE ? await currentWebsite() : null;
  // The website being asked about stays open.
  await openCheck(here ?? text, here && where === 'here' ? 'tab' : where);
});

/* ----------------------------------------- Requests from the extension's pages */

export type Msg =
  | { type: 'link:start' }
  | { type: 'link:cancel' }
  | { type: 'disconnect' }
  | { type: 'look'; tabId: number; url: string }
  | { type: 'page:check'; tabId: number }
  | { type: 'link:view'; text: string }
  | { type: 'link:check'; text: string }
  | { type: 'download'; id: number; keep: boolean }
  | { type: 'leave'; tabId: number }
  | { type: 'open-anyway'; tabId: number };

async function handle(m: Msg): Promise<unknown> {
  switch (m.type) {
    case 'link:start':
      return startLink();
    case 'link:cancel':
      return chrome.storage.session.remove('link');
    case 'disconnect': {
      // Tell the server first, so the token stops working everywhere.
      let revoked = true;
      try {
        await api('/session', { method: 'DELETE' });
      } catch (e) {
        revoked = e instanceof ApiError && e.status === 401;
      }
      await forget();
      return { revoked };
    }
    case 'look':
      return look(m.tabId, m.url);
    case 'page:check':
      return checkPage(m.tabId);
    case 'link:view':
      return viewLink(m.text);
    case 'link:check':
      return openCheck(m.text);
    case 'download':
      return decide(m.id, m.keep);
    case 'leave':
      await chrome.tabs.update(m.tabId, { url: await safePlace(m.tabId) });
      return null;
    case 'open-anyway': {
      const s = await tabState(m.tabId);
      if (!s || !/^https?:/i.test(s.url)) return null;
      if (s.view.confirmed) throw new Error('ChekueIT keeps confirmed scams blocked.');
      await saveSession('allow', [...new Set([...((await session<string[]>('allow')) ?? []), s.view.host])]);
      await addEvent({ at: Date.now(), host: s.view.host, kind: 'opened_anyway', reason: s.view.reasons[0] ?? '' });
      await chrome.tabs.update(m.tabId, { url: s.url });
      return null;
    }
  }
}

chrome.runtime.onMessage.addListener((m: Msg | HoverQuestion, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  // The only thing a web page's side may ask. It learns nothing but the warning it draws.
  if (m.type === 'hover') {
    if (!sender.tab || !sender.url || typeof m.url !== 'string' || typeof m.text !== 'string') return;
    hovered(m, sender.tab, sender.url).then(reply, () => reply(null));
    return true;
  }
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  handle(m).then(
    (data) => reply({ ok: true, data }),
    (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : 'Something went wrong.' })
  );
  return true;
});

/* ------------------------------------------------------- Right-click and timers */

/** A link written as plain text gets a link check. Anything else goes to Sentry. */
function fromText(id: number, text: string): Task {
  const r = readLink(text);
  return r.ok ? { id, kind: 'verify', url: r.text } : { id, kind: 'sentry', text: text.slice(0, 3500) };
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'verify-page' || !tab) return;
  openPanel(tab);
  void (async () => {
    // The shortcut lets the extension see this tab's address, as a click on its icon does.
    const url = tab.url ?? (tab.id === undefined ? undefined : (await tabState(tab.id))?.url);
    await saveSession('task', (url && publicHost(url) ? { id: Date.now(), kind: 'verify', url } : { id: Date.now(), kind: 'open', tab: 'overview' }) satisfies Task);
  })();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  // First and without waiting: Chrome only opens the panel directly from the click.
  openPanel(tab);
  const id = Date.now();
  const url = info.pageUrl ?? tab.url ?? '';
  const task: Task | null =
    info.menuItemId === 'link' && info.linkUrl ? { id, kind: 'verify', url: info.linkUrl.slice(0, 2048) }
      : info.menuItemId === 'text' && info.selectionText ? fromText(id, info.selectionText)
        : info.menuItemId === 'image' ? { id, kind: 'qr' }
          : info.menuItemId === 'page' && bareUrl(url) ? { id, kind: 'verify', url } : null;
  if (task) void saveSession('task', task);
});

async function refresh(): Promise<void> {
  const { auth } = await local('auth');
  if (!auth) return;
  if (await once('account', loadAccount).catch(() => null)) await blocklist(true);
}
chrome.runtime.onInstalled.addListener((d) => {
  void chrome.alarms.create('refresh', { periodInMinutes: 30 });
  // 0.1.0 kept its token and settings in another shape and could be used without a plan.
  if (d.reason === 'update' && d.previousVersion?.startsWith('0.')) void chrome.storage.local.clear().then(syncLook);
  else void syncLook().then(refresh);
});
chrome.runtime.onStartup.addListener(() => void syncLook().then(refresh));
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'refresh') void refresh();
});
