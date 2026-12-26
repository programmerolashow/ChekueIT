/**
 * "Install the app" banner that slides down from the top of the page.
 *
 * - Chrome / Edge / Samsung (Android and desktop): the Install button opens the
 *   browser's own install window via the captured beforeinstallprompt event.
 *   Without the event (Incognito, other Android browsers, or it hasn't fired
 *   yet) the banner shows the browser-menu steps instead, and switches to the
 *   button if the event arrives later. Shown to signed-out visitors too.
 * - iPhone / iPad: no install API exists, so the banner shows the manual steps
 *   (Share, then Add to Home Screen).
 * - Safari on Mac: File, then Add to Dock.
 * - Hidden when already running as the installed app. Closing it (or declining
 *   Chrome's window) snoozes it for 14 days on this device.
 *
 * It mounts into its own root so it works on the landing page and in the app
 * without either one knowing about it.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Download, Share2, X } from '../ui/icons';
import { cx } from '../ui/primitives';
import { LanguageRoot } from '../../i18n/LanguageRoot';
import {
  clearInstallPrompt,
  detectInstallPlatform,
  getInstallPrompt,
  isInstalledApp,
  onInstallStateChange,
  type InstallPlatform,
} from '../../lib/pwa';

const SNOOZE_KEY = 'chekueit.install.snoozedUntil';
const SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;
/** Let the page settle before sliding in, so it doesn't fight the first paint. */
const SHOW_DELAY_MS = 2500;

function isSnoozed(): boolean {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
}
function snooze(): void {
  try {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
  } catch {
    /* storage unavailable: it just shows again next visit */
  }
}

function useInstallState() {
  const prompt = useSyncExternalStore(onInstallStateChange, getInstallPrompt, () => null);
  const installed = useSyncExternalStore(onInstallStateChange, isInstalledApp, () => false);
  return { prompt, installed };
}

/**
 * Phone-sized or touch-first screen. The user agent alone isn't enough: a phone
 * on "Desktop site" or a narrow window reports as desktop Chrome.
 */
const MOBILE_QUERY = '(max-width: 767px), (pointer: coarse)';
function useIsMobileScreen(): boolean {
  return useSyncExternalStore(
    (fn) => {
      const mq = window.matchMedia?.(MOBILE_QUERY);
      mq?.addEventListener('change', fn);
      return () => mq?.removeEventListener('change', fn);
    },
    () => window.matchMedia?.(MOBILE_QUERY).matches ?? false,
    () => false
  );
}

function InstallBanner({ platform }: { platform: InstallPlatform }) {
  const { prompt, installed } = useInstallState();
  const mobile = useIsMobileScreen() || platform === 'android';
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(isSnoozed);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(t);
  }, []);

  const oneTap = platform === 'android' || platform === 'desktop-chromium';
  // Chrome only hands over its one-tap install some of the time (never in
  // Incognito, not in every Android browser, sometimes late). Without it the
  // banner still shows, with the browser-menu steps instead of the button, so
  // first-time visitors on the landing page always learn how to install.
  const canShow = !installed && !closed;
  const isEdge = /Edg\//.test(navigator.userAgent);
  const visible = ready && canShow;

  const close = () => {
    snooze();
    setClosed(true);
  };

  const install = async () => {
    if (!prompt || busy) return;
    setBusy(true);
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      // The event can only be used once either way.
      clearInstallPrompt();
      if (outcome === 'dismissed') snooze();
      setClosed(true);
    } catch {
      clearInstallPrompt();
      setClosed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="Install ChekueIT"
      aria-hidden={!visible}
      inert={!visible}
      className={cx(
        'fixed inset-x-0 top-0 z-[60] px-3 sm:px-4 pt-safe pointer-events-none print:hidden',
        'transition-transform duration-300 ease-out motion-reduce:transition-none',
        visible ? 'translate-y-0' : '-translate-y-[calc(100%+1rem)]'
      )}
    >
      <div className="pointer-events-auto mx-auto mt-3 max-w-xl bg-surface border border-line rounded-2xl p-3 sm:p-3.5 flex items-start gap-3">
        <img src="/icons/icon-192.png" alt="" className="size-10 rounded-xl shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Install ChekueIT for quick access</p>
          {oneTap && !prompt ? (
            <p className="text-xs text-ink-muted mt-0.5">
              {mobile ? (
                <>
                  Tap <Strong>⋮</Strong> at the top right of your browser, then <Strong>Add to Home screen</Strong> or{' '}
                  <Strong>Install app</Strong>.
                </>
              ) : isEdge ? (
                <>
                  Click <Strong>…</Strong> at the top right, then <Strong>Apps</Strong> › <Strong>Install this site as an app</Strong>.
                </>
              ) : (
                <>
                  Click <Strong>⋮</Strong> at the top right, then <Strong>Cast, save and share</Strong> › <Strong>Install page as app</Strong>.
                </>
              )}
            </p>
          ) : oneTap ? (
            <p className="text-xs text-ink-muted mt-0.5">
              {mobile
                ? 'Add it to your home screen and open it in one tap, like any other app on your phone.'
                : 'Open it from your desktop or taskbar, like any other app.'}
            </p>
          ) : platform === 'ios' ? (
            <p className="text-xs text-ink-muted mt-0.5">
              Tap <Share2 className="inline size-3.5 align-[-2px] text-ink" aria-label="Share" /> <span className="text-ink font-medium">Share</span>, then{' '}
              <span className="text-ink font-medium">Add to Home Screen</span>.
            </p>
          ) : (
            <p className="text-xs text-ink-muted mt-0.5">
              In the menu bar, choose <span className="text-ink font-medium">File</span>, then <span className="text-ink font-medium">Add to Dock</span>.
            </p>
          )}
          {oneTap && prompt && (
            <button
              type="button"
              onClick={() => void install()}
              disabled={busy || !prompt}
              className="mt-2.5 h-9 px-4 inline-flex items-center gap-2 rounded-full bg-brand text-brand-ink text-sm font-medium hover:bg-brand-hover disabled:opacity-60"
            >
              <Download className="size-4" />
              Install
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={close}
          aria-label="Not now"
          className="size-9 -me-1 -mt-1 shrink-0 inline-flex items-center justify-center rounded-full text-ink-muted hover:bg-sunken hover:text-ink"
        >
          <X className="size-5" />
        </button>
      </div>
    </div>
  );
}

function Strong({ children }: { children: ReactNode }) {
  return <span className="text-ink font-medium">{children}</span>;
}

/** Call once at startup. Does nothing where installing isn't possible. */
export function mountInstallBanner(): void {
  if (isInstalledApp()) return;
  const platform = detectInstallPlatform();
  if (platform === 'unsupported') return;
  const host = document.createElement('div');
  host.id = 'install-banner-root';
  document.body.appendChild(host);
  createRoot(host).render(<LanguageRoot page={() => <InstallBanner platform={platform} />} />);
}
