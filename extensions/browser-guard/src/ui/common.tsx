/** Pieces shared by the popup, the side panel and the warning page. Page data is only ever drawn as text. */
import { StrictMode, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { SiteLevel } from '../../../../src/shared/browserGuard.ts';
import { AlertOctagon, AlertTriangle, HelpCircle, Lock, Shield, ShieldCheck, type IconComponent } from '../../../../src/components/ui/icons';
import type { Tone } from '../../../../src/components/ui/primitives';
import type { Msg } from '../background.ts';
import { accessOf, DEFAULT_SETTINGS, type Access, type LocalState, type Settings, type ViewLevel } from '../state.ts';
import './styles.css';

export function mount(node: ReactNode): void {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => document.documentElement.classList.toggle('dark', dark.matches);
  apply();
  dark.addEventListener('change', apply);
  createRoot(document.getElementById('root')!).render(<StrictMode>{node}</StrictMode>);
}

export async function ask<T = unknown>(m: Msg): Promise<T> {
  const r = (await chrome.runtime.sendMessage(m)) as { ok: boolean; data: T; error?: string } | undefined;
  if (!r?.ok) throw new Error(r?.error || 'Something went wrong. Please try again.');
  return r.data;
}
export const openTab = (url: string) => void chrome.tabs.create({ url });
export const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

/** One stored value, kept up to date. undefined until it has been read, then null when there is none. */
export function useStored<T>(area: 'local' | 'session', key: string | null): T | null | undefined {
  const [value, setValue] = useState<{ key: string | null; v: T | null } | undefined>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    void chrome.storage[area].get(key).then((r) => live && setValue({ key, v: (r[key] as T | undefined) ?? null }));
    const on = (changes: Record<string, chrome.storage.StorageChange>, a: string) => {
      if (a === area && key in changes) setValue({ key, v: (changes[key]!.newValue as T | undefined) ?? null });
    };
    chrome.storage.onChanged.addListener(on);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(on);
    };
  }, [area, key]);
  return value && value.key === key ? value.v : undefined;
}

export interface GuardState {
  ready: boolean;
  access: Access;
  snapshot: LocalState['snapshot'] | null;
  settings: Settings;
  consentAt: number | null;
}
export function useGuard(): GuardState {
  const auth = useStored<LocalState['auth']>('local', 'auth');
  const snapshot = useStored<LocalState['snapshot']>('local', 'snapshot');
  const settings = useStored<Settings>('local', 'settings');
  const consentAt = useStored<number>('local', 'consentAt');
  return {
    ready: auth !== undefined && snapshot !== undefined && settings !== undefined && consentAt !== undefined,
    access: accessOf(auth ?? undefined, snapshot ?? undefined),
    snapshot: snapshot ?? null,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    consentAt: consentAt ?? null,
  };
}

/** Runs something once at a time and keeps its error for the page. */
export function useAction(): { busy: boolean; error: string | null; run: (fn: () => Promise<unknown>) => Promise<void>; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

/** Words for each level. None of them says "safe": nothing found is not proof. */
export const LEVEL: Record<ViewLevel, { label: string; tone: Tone; Icon: IconComponent; text: string }> = {
  danger: { label: 'Dangerous', tone: 'critical', Icon: AlertOctagon, text: 'Leave this website. Do not enter passwords, codes or card details.' },
  caution: { label: 'Be careful', tone: 'elevated', Icon: AlertTriangle, text: 'There are warning signs. They are not proof, so verify the website before you share anything.' },
  none: { label: 'No known warnings', tone: 'low', Icon: ShieldCheck, text: 'Nothing is known against this website. That does not prove it is honest.' },
  unknown: { label: 'Could not tell', tone: 'neutral', Icon: HelpCircle, text: 'There was not enough information, so this says nothing for or against the website.' },
  unchecked: { label: 'Not checked', tone: 'neutral', Icon: Shield, text: 'It is not on the list of confirmed scams. Verify it to learn more.' },
  checking: { label: 'Checking', tone: 'neutral', Icon: Shield, text: 'Looking up this website…' },
  paused: { label: 'Paused here', tone: 'neutral', Icon: Lock, text: 'You turned Browser Guard off for this website.' },
  not_web: { label: 'Nothing to check', tone: 'neutral', Icon: Shield, text: 'Open a public website to check it.' },
  off: { label: 'Protection is off', tone: 'neutral', Icon: Lock, text: 'Browser Guard is not active.' },
};
export const SOURCE_TEXT: Record<string, string> = {
  clean: 'Not listed', malicious: 'Listed as dangerous', suspicious: 'Reported', unknown: 'No record', unavailable: 'Did not answer', unconfigured: 'Not used',
};
export type { SiteLevel };

export function Loading({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-[13px] text-ink-muted">
      <span className="size-4 shrink-0 rounded-full border-2 border-line-strong border-t-brand animate-spin" aria-hidden="true" />
      {text}
    </p>
  );
}

export const time = (v: string | number) => new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const day = (v: string | number) => new Date(v).toLocaleDateString(undefined, { dateStyle: 'medium' });
