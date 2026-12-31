import { useEffect, useState } from 'react';
import { publicHost } from '../../../../src/shared/browserGuard.ts';
import { Button, Card, cx, Notice } from '../../../../src/components/ui/primitives';
import { SERVER } from '../config.ts';
import { patchSettings, type Settings as S } from '../state.ts';
import { openShortcuts } from '../browser.ts';
import { ask, type GuardState } from './common.tsx';
import { FullProtection } from './Gate.tsx';
import { allowEveryPage } from './page.tsx';
import { useCurrentTab } from './site.tsx';

function Switch({ on, label, text, onChange }: { on: boolean; label: string; text: string; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-start justify-between gap-4 py-3 text-start">
      <span className="min-w-0"><span className="block text-sm font-medium text-ink">{label}</span><span className="block text-[13px] leading-5 text-ink-muted">{text}</span></span>
      <span className={cx('mt-0.5 flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors', on ? 'bg-brand' : 'bg-line-strong')} aria-hidden="true"><span className={cx('size-5 rounded-full bg-surface transition-transform', on && 'translate-x-4')} /></span>
    </button>
  );
}

export function SettingsTab({ guard }: { guard: GuardState }) {
  const s = guard.settings;
  const { tab, state } = useCurrentTab();
  const [note, setNote] = useState<string | null>(null);
  const [keys, setKeys] = useState<chrome.commands.Command[]>([]);
  useEffect(() => void chrome.commands.getAll().then(setKeys), []);
  const set = (patch: Partial<S>) => void patchSettings(patch);
  const host = state ? publicHost(state.url) : null;
  const paused = !!host && s.pausedSites.includes(host);
  const notify = async (on: boolean) => {
    setNote(null);
    if (on && !(await chrome.permissions.request({ permissions: ['notifications'] }))) return setNote('Your browser needs your permission to show notifications.');
    if (!on) await chrome.permissions.remove({ permissions: ['notifications'] }).catch(() => false);
    set({ notifications: on });
  };
  /** Chrome keeps its own list, and the person can change it there. */
  const [mayRead, setMayRead] = useState(true);
  useEffect(() => void chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] }).then(setMayRead), [s.pageChecks, s.linkHover]);
  const [mayWatch, setMayWatch] = useState(true);
  useEffect(() => void chrome.permissions.contains({ permissions: ['downloads'] }).then(setMayWatch), [s.downloadChecks]);
  const downloads = async (on: boolean) => {
    setNote(null);
    if (on && !(await chrome.permissions.request({ permissions: ['downloads'] }))) return setNote('Your browser needs your permission before Browser Guard can check downloads.');
    if (!on) await chrome.permissions.remove({ permissions: ['downloads'] }).catch(() => false);
    set({ downloadChecks: on });
  };
  const pages = async (key: 'pageChecks' | 'linkHover', on: boolean) => {
    setNote(null);
    if (on) {
      const yes = await allowEveryPage({ [key]: true });
      setMayRead(yes);
      if (!yes) setNote('Your browser needs your permission before Browser Guard can do this.');
      return;
    }
    await patchSettings({ [key]: false });
    // Given back once nothing needs it.
    if (!s[key === 'pageChecks' ? 'linkHover' : 'pageChecks']) await chrome.permissions.remove({ origins: ['http://*/*', 'https://*/*'] }).catch(() => false);
  };
  const pause = async (site: string, on: boolean) => {
    await patchSettings({ pausedSites: on ? [...new Set([...s.pausedSites, site])] : s.pausedSites.filter((x) => x !== site) });
    if (tab && state && site === host) await ask({ type: 'look', tabId: tab.id, url: state.url });
  };
  return (
    <div className="space-y-4">
      <Card padded={false} className="px-4 py-1">
        <div className="divide-y divide-line">
          {guard.access === 'active' && <Switch on={s.siteChecks} label="Automatic website checks" text="Sends the name of each website you visit, such as example.com, to ChekueIT for a quick check. Never in incognito windows." onChange={(v) => set({ siteChecks: v })} />}
          {guard.access === 'active' && <Switch on={s.pageChecks && mayRead} label="Read pages for warning signs" text="Looks at each page you open for forms that ask for private details, misleading links and QR codes. Pages are read on this device and not sent. Never mail, chat or incognito windows." onChange={(v) => void pages('pageChecks', v)} />}
          {guard.access === 'active' && <Switch on={s.linkHover && mayRead} label="Link warnings" text="Warns beside a link when you point at it, before you open it. Decided on this device; links are not sent. Works on pages you open from now on, except mail and chat websites." onChange={(v) => void pages('linkHover', v)} />}
          <Switch on={s.phishingWarnings} label="Phishing warnings" text="Shows a full-page warning before dangerous websites. Confirmed scams are always stopped." onChange={(v) => set({ phishingWarnings: v })} />
          {guard.access === 'active' && <Switch on={s.downloadChecks && mayWatch} label="Download checks" text="Holds a download when its name or origin looks wrong, such as a program named like a PDF. Files are not opened or sent, and this is not a virus scan." onChange={(v) => void downloads(v)} />}
          {guard.access === 'active' && <Switch on={s.askLookalikes} label="Ask before look-alike websites" text="Pauses before a website whose name imitates a well-known one, so you can choose the official website instead." onChange={(v) => set({ askLookalikes: v })} />}
          <Switch on={s.redirectWarnings} label="Redirect warnings" text="Tells you when a link sends you to a different website that has warning signs." onChange={(v) => set({ redirectWarnings: v })} />
          <Switch on={s.notifications} label="Notifications" text="A notification from your browser when a website has warning signs." onChange={(v) => void notify(v)} />
          <Switch on={s.contextMenu} label="Right-click menu" text={guard.access === 'active' ? 'Adds ChekueIT to the menu for links, selected text, pictures and pages.' : 'Adds ChekueIT to the menu for links, selected text and pages.'} onChange={(v) => set({ contextMenu: v })} />
        </div>
        {note && <Notice tone="elevated" className="mb-3">{note}</Notice>}
      </Card>
      {guard.access !== 'active' && <FullProtection guard={guard} short />}
      <Card padded={false} className="space-y-2 p-4">
        <h2 className="text-[15px] font-semibold text-ink">Quick ways to check</h2>
        <ul className="list-disc space-y-1 ps-4 text-[13px] leading-5 text-ink-muted">
          <li>Address bar: type chekueit, press Space, then paste a link.</li>
          {keys.map((k) => <li key={k.name}>{k.name === 'verify-page' ? 'Verify this website: ' : 'Open Browser Guard: '}<kbd className="font-mono text-ink">{k.shortcut || 'no shortcut set'}</kbd></li>)}
        </ul>
        <Button size="sm" onClick={openShortcuts}>Change shortcuts</Button>
      </Card>
      <Card padded={false} className="space-y-3 p-4">
        <h2 className="text-[15px] font-semibold text-ink">Websites</h2>
        {host && <Switch on={!paused} label={`Protect me on ${host}`} text="Turn this off if you trust the website and Browser Guard gets in the way." onChange={(v) => void pause(host, !v)} />}
        {s.pausedSites.length > 0 ? (
          <ul className="divide-y divide-line">{s.pausedSites.map((p) => <li key={p} className="flex items-center justify-between gap-2 py-2 text-sm text-ink"><span className="min-w-0 break-all">{p}</span><Button size="sm" onClick={() => void pause(p, false)}>Protect again</Button></li>)}</ul>
        ) : <p className="text-[13px] text-ink-muted">Browser Guard is on for every website.</p>}
      </Card>
      <p className="px-1 text-xs leading-5 text-ink-faint">Browser Guard never reads what you type, such as passwords and card details, or your messages. <a className="underline underline-offset-2" href={`${SERVER}/privacy`} target="_blank" rel="noreferrer">Privacy policy</a></p>
    </div>
  );
}
