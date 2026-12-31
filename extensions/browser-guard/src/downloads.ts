/**
 * Downloads: looks at the name and the origin of each file, on this device, before it is
 * opened. The file is never read or sent. Only with full protection, the setting, and
 * Chrome's own permission for downloads.
 */
import { judgeDownload, type DownloadVerdict } from '../../../src/server/downloadSignals.ts';
import { publicHost, type SiteScan } from '../../../src/shared/browserGuard.ts';
import { SERVER } from './config.ts';
import { guardRules } from './pages.ts';
import { candidateHashes, isKnownOfficial, lookalikeFor, type KnownBrand } from './shared.ts';
import { addEvent, getSettings, saveSession, session } from './state.ts';

export interface HeldDownload extends DownloadVerdict {
  id: number;
  name: string;
  host: string;
  at: number;
  done?: 'kept' | 'removed';
}
export const downloadKey = (id: number) => `download:${id}`;

type Lists = () => Promise<{ brands: KnownBrand[]; hashes: Set<string> }>;
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

async function inspect(item: chrome.downloads.DownloadItem, lists: Lists): Promise<HeldDownload | null> {
  const url = item.finalUrl || item.url;
  if (item.incognito || !/^(https?|blob:https?):/i.test(url)) return null;
  // A file made inside a page (blob:) belongs to that page's website.
  const from = url.replace(/^blob:/i, '');
  const host = publicHost(from);
  if (!host) return null;
  const s = await getSettings();
  const { brands, hashes } = await lists();
  const page = item.referrer && publicHost(item.referrer) ? item.referrer : null;
  const confirmed = [from, item.url.replace(/^blob:/i, ''), ...(page ? [page] : [])].some((u) => candidateHashes(u).some((h) => hashes.has(h)));
  if (!confirmed && (s.pausedSites.includes(host) || new URL(SERVER).hostname === host)) return null;
  const scan = await session<SiteScan>(`site:${host}`);
  const site = isKnownOfficial(host, brands) ? 'none' : scan?.level === 'danger' ? 'danger' : scan?.level === 'caution' || lookalikeFor(from, brands) ? 'caution' : 'none';
  const { downloads } = await guardRules(); // refused without full protection
  const v = judgeDownload({ name: base(item.filename || new URL(from).pathname), host, confirmed, site, encrypted: from.startsWith('https:') }, downloads);
  return v.action === 'none' ? null : { ...v, id: item.id, name: base(item.filename || '') || 'the file', host, at: Date.now() };
}

async function hold(h: HeldDownload): Promise<void> {
  await saveSession(downloadKey(h.id), h);
  if (h.action === 'block') await remove(h.id);
  else await chrome.downloads.pause(h.id).catch(() => undefined); // a small file may already be complete
  await addEvent({ at: h.at, host: h.host, kind: h.action === 'block' ? 'download_stopped' : 'download_held', reason: `${h.name.slice(0, 120)}: ${h.reasons[0]}` });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`download.html#${h.id}`) });
}
/**
 * Stops it, and deletes it when it had already arrived. A small file can arrive
 * while it is being stopped, so this waits until the browser says how it ended:
 * nobody may be told that a file is gone while it is still there.
 */
async function remove(id: number): Promise<void> {
  await chrome.downloads.cancel(id).catch(() => undefined);
  for (let tries = 0; tries < 40; tries++) {
    const [now] = await chrome.downloads.search({ id });
    if (!now || now.state === 'interrupted' || (now.state === 'complete' && !now.exists)) return;
    if (now.state === 'complete') return chrome.downloads.removeFile(id);
    await new Promise((r) => setTimeout(r, 100));
    await chrome.downloads.cancel(id).catch(() => undefined);
  }
  throw new Error('The file could not be deleted. Delete it from your downloads folder and do not open it.');
}

export async function decide(id: number, keep: boolean): Promise<void> {
  const h = await session<HeldDownload>(downloadKey(id));
  if (!h || h.done || h.action === 'block') return;
  if (keep) {
    const [now] = await chrome.downloads.search({ id });
    if (now?.paused) await chrome.downloads.resume(id);
  } else await remove(id);
  await saveSession(downloadKey(id), { ...h, done: keep ? 'kept' : 'removed' });
  if (keep) await addEvent({ at: Date.now(), host: h.host, kind: 'download_kept', reason: h.name.slice(0, 120) });
}

let watching = false;
/** Chrome gives `chrome.downloads` only after the person agreed, so this is called again then. */
export function watchDownloads(isFull: () => Promise<boolean>, lists: Lists): void {
  if (watching || !chrome.downloads?.onCreated) return;
  watching = true;
  const look = async (item: chrome.downloads.DownloadItem) => {
    if (!(await getSettings()).downloadChecks || !(await isFull())) return;
    const h = await inspect(item, lists);
    if (h) await hold(h);
  };
  if (chrome.downloads.onDeterminingFilename) {
    // Chrome waits here before finishing the file, so a warning comes in time. It must always get an answer.
    chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
      let told = false;
      const go = () => {
        if (!told) suggest();
        told = true;
      };
      setTimeout(go, 4000);
      look(item).catch(() => undefined).finally(go);
      return true;
    });
  } else chrome.downloads.onCreated.addListener((item) => void look(item).catch(() => undefined));
}
