/**
 * ChekueIT Browser Guard: service worker.
 *
 * Works only while the connected account has a plan with Browser Guard.
 * - On this device: every page address is compared with the list of confirmed
 *   scams and with well-known names. Nothing is sent.
 * - Automatic website checks, only after the person turns them on: the NAME of a
 *   website (never the page, its text or what is typed) goes to ChekueIT once.
 * - Everything else is sent only when the person asks for it.
 */
import { bareUrl, publicHost, type SiteScan } from '../../../src/shared/browserGuard.ts';
import { api, ApiError, forget, loadAccount } from './api.ts';
import { SERVER } from './config.ts';
import { candidateHashes, isKnownOfficial, lookalikeFor, registrableOf, type KnownBrand } from './shared.ts';
import {
  accessOf, addEvent, getSettings, local, saveLocal, saveSession, session,
  type Blocklist, type Link, type SiteView, type TabState, type Task,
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

async function isActive(): Promise<boolean> {
  const { auth, snapshot } = await local('auth', 'snapshot');
  const access = accessOf(auth, snapshot);
  if (auth && (!snapshot || Date.now() - snapshot.at > ACCOUNT_MAX_AGE)) {
    const p = once('account', loadAccount).then((a) => a.access.allowed, () => false);
    if (access === 'unconfirmed') return p; // nothing known yet, so wait for the answer
  }
  return access === 'active';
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
});

/** Right-click entries and the toolbar mark follow the account and the settings. */
async function syncLook(): Promise<void> {
  const { auth, snapshot, consentAt } = await local('auth', 'snapshot', 'consentAt');
  const active = accessOf(auth, snapshot) === 'active';
  await chrome.action.setBadgeText({ text: active && !consentAt ? '1' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#0b6b57' });
  await chrome.contextMenus.removeAll();
  if (!active || !(await getSettings()).contextMenu) return;
  const web = ['http://*/*', 'https://*/*'];
  const add = (o: chrome.contextMenus.CreateProperties) => chrome.contextMenus.create({ documentUrlPatterns: web, ...o }, () => void chrome.runtime.lastError);
  add({ id: 'link', title: 'Verify with ChekueIT', contexts: ['link'], targetUrlPatterns: web });
  add({ id: 'text', title: 'Analyse with ChekueIT Sentry', contexts: ['selection'] });
  add({ id: 'image', title: 'Check QR codes on this screen with ChekueIT', contexts: ['image'] });
  add({ id: 'page', title: 'Verify this website with ChekueIT', contexts: ['page'] });
}

/* -------------------------------------------------------------- Websites */

const tabKey = (id: number) => `tab:${id}`;
const LEAD = { danger: ['!', '#9c1c38'], caution: ['?', '#b54708'] } as const;

async function show(tabId: number, view: SiteView): Promise<void> {
  const mark = view.level === 'danger' || view.level === 'caution' ? LEAD[view.level] : null;
  // null hands the tab back to the general mark.
  await chrome.action.setBadgeText({ tabId, text: mark ? mark[0] : null as unknown as string }).catch(() => {});
  if (mark) await chrome.action.setBadgeBackgroundColor({ tabId, color: mark[1] }).catch(() => {});
  const title = view.level === 'danger' ? `ChekueIT: do not trust ${view.host}` : view.level === 'caution' ? `ChekueIT: be careful on ${view.host}` : 'ChekueIT Browser Guard';
  await chrome.action.setTitle({ tabId, title }).catch(() => {});
}

const allowed = async (host: string) => ((await session<string[]>('allow')) ?? []).includes(host);

/** What this device already knows about an address. */
async function deviceView(url: string, host: string): Promise<SiteView> {
  const l = await blocklist();
  if (l && candidateHashes(url).some((h) => l.set.has(h))) {
    return { host, level: 'danger', reasons: ['ChekueIT moderators confirmed reports about this address as a scam.'] };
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

/** Replaces the page with the warning. The page reads the details from memory, not from its address. */
async function stop(tabId: number, url: string, view: SiteView, before: TabState | undefined): Promise<void> {
  const safeUrl = before && before.view.level !== 'danger' && before.url !== url ? before.url : before?.safeUrl ?? null;
  await saveSession(tabKey(tabId), { url, view, safeUrl } satisfies TabState);
  await show(tabId, view);
  await addEvent({ at: Date.now(), host: view.host, kind: 'stopped', reason: view.reasons[0] ?? '' });
  await chrome.tabs.update(tabId, { url: chrome.runtime.getURL('guard.html') });
}

async function look(tabId: number, url: string, redirectedFrom?: string): Promise<SiteView> {
  const before = await tabState(tabId);
  const host = publicHost(url) ?? '';
  const keep = async (view: SiteView) => {
    const safeUrl = before && before.view.level !== 'danger' ? before.url : before?.safeUrl ?? null;
    await saveSession(tabKey(tabId), { url, view, safeUrl } satisfies TabState);
    await show(tabId, view);
    return view;
  };
  if (!host || !/^https?:/i.test(url)) return keep({ host: '', level: 'not_web', reasons: [] });
  if (!(await isActive())) return keep({ host, level: 'off', reasons: [] });
  const settings = await getSettings();
  if (settings.pausedSites.includes(host)) return keep({ host, level: 'paused', reasons: [] });

  const l = await blocklist();
  const first = await deviceView(url, host);
  /** Being sent to a website with warning signs is part of the warning. */
  const complete = (v: SiteView): SiteView => ({
    ...v, redirectedFrom,
    reasons: redirectedFrom && settings.redirectWarnings && (v.level === 'danger' || v.level === 'caution') ? [`You started at ${redirectedFrom} and were sent to ${host}.`, ...v.reasons] : v.reasons,
  });
  let view = complete(first);
  const official = isKnownOfficial(host, l?.data.brands ?? []) || new URL(SERVER).hostname === host;
  if (first.level !== 'danger') {
    if (official) view = { ...view, level: 'none' };
    else if (settings.siteChecks && !(await chrome.tabs.get(tabId).then((t) => t.incognito, () => true))) {
      await keep(first.level === 'caution' ? view : { ...view, level: 'checking' });
      try {
        const scan = await siteScan(host);
        view = complete({ host, level: scan.level, reasons: scan.reasons, scan });
      } catch (e) {
        // No answer is never good news: say that it was not checked.
        view = { ...view, level: first.level === 'caution' ? 'caution' : 'unknown', problem: e instanceof Error ? e.message : 'This website could not be checked.' };
      }
      const now = await tabState(tabId);
      if (!now || publicHost(now.url) !== host) return view; // the person has moved on
      url = now.url;
    }
  }
  const risky = view.level === 'danger' || view.level === 'caution';
  if (view.level === 'danger' && settings.phishingWarnings && !(await allowed(host))) {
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

/** Where each tab's current navigation began, to notice being sent somewhere else. */
const began = new Map<number, string>();

chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
  if (d.frameId !== 0 || !/^https?:/i.test(d.url)) return;
  began.set(d.tabId, d.url);
  const host = publicHost(d.url);
  if (!host || !(await isActive())) return;
  const s = await getSettings();
  if (!s.phishingWarnings || s.pausedSites.includes(host) || (await allowed(host))) return;
  const view = await deviceView(d.url, host);
  if (view.level === 'danger') await stop(d.tabId, d.url, view, await tabState(d.tabId));
});

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return;
  if (d.url.startsWith(chrome.runtime.getURL(''))) return; // our warning page keeps the state it shows
  const start = began.get(d.tabId);
  began.delete(d.tabId);
  let from: string | undefined;
  const q = d.transitionQualifiers as string[];
  if (q.includes('server_redirect')) from = start;
  if (q.includes('client_redirect')) from = (await tabState(d.tabId))?.url ?? from;
  const a = from && publicHost(from);
  const b = publicHost(d.url);
  await look(d.tabId, d.url, a && b && registrableOf(a) !== registrableOf(b) ? a : undefined);
});

chrome.webNavigation.onHistoryStateUpdated.addListener(async (d) => {
  if (d.frameId !== 0) return;
  const s = await tabState(d.tabId);
  if (s && publicHost(s.url) === publicHost(d.url)) await saveSession(tabKey(d.tabId), { ...s, url: d.url });
});
chrome.tabs.onRemoved.addListener((id) => {
  began.delete(id);
  void chrome.storage.session.remove(tabKey(id));
});

/* -------------------------------------------------------------- Connecting */

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'a computer';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : 'Chrome';
  return `${browser} on ${os}`;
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

/* ----------------------------------------- Requests from the extension's pages */

export type Msg =
  | { type: 'link:start' }
  | { type: 'link:cancel' }
  | { type: 'disconnect' }
  | { type: 'look'; tabId: number; url: string }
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
    case 'leave': {
      const s = await tabState(m.tabId);
      await chrome.tabs.update(m.tabId, { url: s?.safeUrl && /^https?:/i.test(s.safeUrl) ? s.safeUrl : 'chrome://newtab/' });
      return null;
    }
    case 'open-anyway': {
      const s = await tabState(m.tabId);
      if (!s || !/^https?:/i.test(s.url)) return null;
      await saveSession('allow', [...new Set([...((await session<string[]>('allow')) ?? []), s.view.host])]);
      await addEvent({ at: Date.now(), host: s.view.host, kind: 'opened_anyway', reason: s.view.reasons[0] ?? '' });
      await chrome.tabs.update(m.tabId, { url: s.url });
      return null;
    }
  }
}

chrome.runtime.onMessage.addListener((m: Msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  handle(m).then(
    (data) => reply({ ok: true, data }),
    (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : 'Something went wrong.' })
  );
  return true;
});

/* ------------------------------------------------------- Right-click and timers */

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  // First and without waiting: Chrome only opens the panel directly from the click.
  void chrome.sidePanel.open({ windowId: tab.windowId });
  const id = Date.now();
  const url = info.pageUrl ?? tab.url ?? '';
  const task: Task | null =
    info.menuItemId === 'link' && info.linkUrl ? { id, kind: 'verify', url: info.linkUrl.slice(0, 2048) }
      : info.menuItemId === 'text' && info.selectionText ? { id, kind: 'sentry', text: info.selectionText.slice(0, 3500) }
        : info.menuItemId === 'image' ? { id, kind: 'qr' }
          : info.menuItemId === 'page' && bareUrl(url) ? { id, kind: 'verify', url } : null;
  if (task) void saveSession('task', task);
});

async function refresh(): Promise<void> {
  const { auth } = await local('auth');
  if (!auth) return;
  const a = await once('account', loadAccount).catch(() => null);
  if (a?.access.allowed) await blocklist(true);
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
