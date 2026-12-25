/**
 * ChekueIT Browser Guard: service worker.
 *
 * Automatic protection is LOCAL: the extension downloads the hashes of links
 * and domains ChekueIT moderators have confirmed as scams, and compares each
 * page you open against them on your machine. Nothing about your browsing is
 * sent to ChekueIT. A confirmed scam is interrupted with a warning page; a
 * look-alike of a known brand only gets a badge (similarity is not proof).
 *
 * A full check (threat feeds, redirects, page analysis) is sent to ChekueIT only
 * when you ask for it: the popup's "Check this page" or the right-click menu.
 */
import { candidateHashes, lookalikeFor, SERVERS, summariseReport, type CheckSummary, type KnownBrand, type LocalVerdict, type ServerId } from './shared.ts';

interface Settings {
  server: ServerId;
  protection: boolean;
}
interface Auth {
  token: string;
  server: ServerId;
  account: { email: string | null; name: string | null };
}
interface Blocklist {
  server: ServerId;
  fetchedAt: number;
  hashes: string[];
  brands: KnownBrand[];
}

const DEFAULT_SETTINGS: Settings = { server: 'production', protection: true };
const BLOCKLIST_MAX_AGE = 30 * 60_000;
const CHECK_CACHE_MS = 10 * 60_000;

let blockSet: Set<string> | null = null;
let blockMeta: Blocklist | null = null;

async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}
async function getAuth(): Promise<Auth | null> {
  const s = await getSettings();
  const auth = (await chrome.storage.local.get('auth')).auth as Auth | undefined;
  return auth && auth.server === s.server ? auth : null;
}

async function api(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}) {
  const s = await getSettings();
  const auth = init.auth === false ? null : await getAuth();
  const res = await fetch(`${SERVERS[s.server]}/api${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(auth ? { Authorization: `Bearer ${auth.token}` } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data?.code === 'extension_unlinked') await chrome.storage.local.remove('auth');
  if (!res.ok) throw new Error(data?.error || `ChekueIT returned HTTP ${res.status}.`);
  return data;
}

async function loadBlocklist(force = false): Promise<Blocklist | null> {
  const s = await getSettings();
  if (!blockMeta) {
    const { blocklist } = await chrome.storage.local.get('blocklist');
    if (blocklist) {
      blockMeta = blocklist as Blocklist;
      blockSet = new Set(blockMeta.hashes);
    }
  }
  const stale = !blockMeta || blockMeta.server !== s.server || Date.now() - blockMeta.fetchedAt > BLOCKLIST_MAX_AGE;
  if (force || stale) {
    try {
      const data = await api('/extension/blocklist', { auth: false });
      blockMeta = { server: s.server, fetchedAt: Date.now(), hashes: data.hashes ?? [], brands: data.brands ?? [] };
      blockSet = new Set(blockMeta.hashes);
      await chrome.storage.local.set({ blocklist: blockMeta });
    } catch (e) {
      console.warn('[guard] blocklist refresh failed:', e);
    }
  }
  return blockMeta && blockMeta.server === s.server ? blockMeta : null;
}

async function localVerdict(url: string): Promise<LocalVerdict> {
  if (!/^https?:/i.test(url)) return { kind: 'not_web' };
  const list = await loadBlocklist();
  if (list && blockSet) {
    if (candidateHashes(url).some((h) => blockSet!.has(h))) return { kind: 'confirmed_scam' };
    const match = lookalikeFor(url, list.brands);
    if (match) return { kind: 'lookalike', match };
  }
  return { kind: 'none' };
}

async function allowedHosts(): Promise<string[]> {
  const { allow } = await chrome.storage.session.get('allow');
  return (allow as string[] | undefined) ?? [];
}

async function setBadge(tabId: number, v: LocalVerdict) {
  const text = v.kind === 'confirmed_scam' ? '!' : v.kind === 'lookalike' ? '?' : '';
  const color = v.kind === 'confirmed_scam' ? '#b42318' : '#b54708';
  await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (text) await chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  await chrome.action
    .setTitle({
      tabId,
      title:
        v.kind === 'confirmed_scam'
          ? 'ChekueIT: confirmed scam page'
          : v.kind === 'lookalike'
            ? `ChekueIT: this site may be imitating ${v.match.brand}`
            : 'ChekueIT Browser Guard',
    })
    .catch(() => {});
}

// Interrupt confirmed scams before the page loads.
chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
  if (d.frameId !== 0) return;
  const s = await getSettings();
  if (!s.protection) return;
  const v = await localVerdict(d.url);
  if (v.kind !== 'confirmed_scam') return;
  const host = new URL(d.url).hostname;
  if ((await allowedHosts()).includes(host)) return;
  await chrome.tabs.update(d.tabId, { url: chrome.runtime.getURL(`guard.html#block?u=${encodeURIComponent(d.url)}`) });
});

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return;
  const s = await getSettings();
  await setBadge(d.tabId, s.protection ? await localVerdict(d.url) : { kind: 'none' });
});

async function fullCheck(url: string, force = false): Promise<CheckSummary> {
  const key = `check:${url}`;
  if (!force) {
    const cached = (await chrome.storage.session.get(key))[key] as CheckSummary | undefined;
    if (cached && Date.now() - cached.at < CHECK_CACHE_MS) return cached;
  }
  const data = await api('/extension/check', { method: 'POST', body: { url } });
  const summary = summariseReport(url, data.report);
  if (summary.score >= 20) summary.reportUrl = `${SERVERS[(await getSettings()).server]}/#/community`;
  await chrome.storage.session.set({ [key]: summary });
  return summary;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : /CrOS/.test(ua) ? 'ChromeOS' : 'unknown OS';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : 'Chrome';
  return `${browser} on ${os}`;
}

type Msg =
  | { type: 'status'; url: string }
  | { type: 'check'; url: string; force?: boolean }
  | { type: 'settings'; patch: Partial<Settings> }
  | { type: 'link:start' }
  | { type: 'link:poll' }
  | { type: 'link:cancel' }
  | { type: 'unlink' }
  | { type: 'allow'; url: string; tabId?: number }
  | { type: 'refresh' };

async function handle(msg: Msg, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'status': {
      const settings = await getSettings();
      const auth = await getAuth();
      const list = await loadBlocklist();
      const { link } = await chrome.storage.session.get('link');
      const key = `check:${msg.url}`;
      const cached = (await chrome.storage.session.get(key))[key] as CheckSummary | undefined;
      return {
        settings,
        account: auth?.account ?? null,
        local: await localVerdict(msg.url),
        lastCheck: cached && Date.now() - cached.at < CHECK_CACHE_MS ? cached : null,
        blocklist: list ? { count: list.hashes.length, fetchedAt: list.fetchedAt } : null,
        link: link ?? null,
        serverUrl: SERVERS[settings.server],
      };
    }
    case 'check':
      return fullCheck(msg.url, msg.force);
    case 'settings': {
      const cur = await getSettings();
      const next = { ...cur, ...msg.patch };
      await chrome.storage.local.set({ settings: next });
      if (msg.patch.server && msg.patch.server !== cur.server) {
        blockMeta = null;
        blockSet = null;
        await chrome.storage.session.remove('link');
        await loadBlocklist(true);
      }
      return next;
    }
    case 'refresh':
      await loadBlocklist(true);
      return { ok: true };
    case 'link:start': {
      const data = await api('/extension/link/start', { method: 'POST', body: { deviceName: deviceName() }, auth: false });
      const link = { userCode: data.userCode, pollSecret: data.pollSecret, verifyUrl: data.verifyUrl, expiresAt: Date.now() + data.expiresInSec * 1000 };
      await chrome.storage.session.set({ link });
      await chrome.tabs.create({ url: data.verifyUrl });
      return { userCode: link.userCode, verifyUrl: link.verifyUrl, expiresAt: link.expiresAt };
    }
    case 'link:poll': {
      const link = (await chrome.storage.session.get('link')).link as { pollSecret: string; expiresAt: number } | undefined;
      if (!link) return { status: 'none' };
      if (Date.now() > link.expiresAt) {
        await chrome.storage.session.remove('link');
        return { status: 'expired' };
      }
      const data = await api('/extension/link/poll', { method: 'POST', body: { pollSecret: link.pollSecret }, auth: false });
      if (data.status === 'approved' && data.token) {
        const s = await getSettings();
        await chrome.storage.local.set({ auth: { token: data.token, server: s.server, account: data.account } satisfies Auth });
        await chrome.storage.session.remove('link');
        return { status: 'approved', account: data.account };
      }
      if (data.status === 'expired') await chrome.storage.session.remove('link');
      return { status: data.status };
    }
    case 'link:cancel':
      await chrome.storage.session.remove('link');
      return { ok: true };
    case 'unlink':
      // Forget the token locally. To revoke it on the server, remove the browser
      // in ChekueIT → Browser Guard (it is then refused even if copied).
      await chrome.storage.local.remove('auth');
      return { ok: true };
    case 'allow': {
      const host = new URL(msg.url).hostname;
      const allow = await allowedHosts();
      if (!allow.includes(host)) await chrome.storage.session.set({ allow: [...allow, host] });
      const tabId = msg.tabId ?? sender.tab?.id;
      if (tabId != null) await chrome.tabs.update(tabId, { url: msg.url });
      return { ok: true };
    }
  }
}

chrome.runtime.onMessage.addListener((msg: Msg, sender, sendResponse) => {
  handle(msg, sender).then(
    (r) => sendResponse({ ok: true, data: r }),
    (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) })
  );
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'chk-link', title: 'Check this link with ChekueIT', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'chk-page', title: 'Check this page with ChekueIT', contexts: ['page'] });
  });
  chrome.alarms.create('refresh-blocklist', { periodInMinutes: 30 });
  void loadBlocklist(true);
});
chrome.runtime.onStartup.addListener(() => void loadBlocklist());
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'refresh-blocklist') void loadBlocklist(true);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const url = info.menuItemId === 'chk-link' ? info.linkUrl : info.pageUrl ?? tab?.url;
  if (!url || !/^https?:/i.test(url)) return;
  void chrome.tabs.create({ url: chrome.runtime.getURL(`guard.html#check?u=${encodeURIComponent(url)}`), index: tab ? tab.index + 1 : undefined });
});
