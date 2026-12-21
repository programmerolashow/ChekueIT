/**
 * Installable app (PWA) support.
 *
 * - Share target: Android's share sheet opens /share?title=&text=&url=. The
 *   shared content is kept in sessionStorage (so it survives sign-in) and the
 *   address is cleaned up. A link opens "Check a link" prefilled; plain text
 *   opens Sentry with the text ready to send. Nothing is checked until the user
 *   presses the button.
 * - Service worker (/sw.js): caches only the app shell, never /api/*.
 */
const KEY = 'chekueit.share';
const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;

interface Shared {
  link?: string;
  text?: string;
}

function read(): Shared | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Shared) : null;
  } catch {
    return null;
  }
}
function write(v: Shared | null) {
  try {
    if (v && (v.link || v.text)) sessionStorage.setItem(KEY, JSON.stringify(v));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Call once at startup, before routing. */
export function captureShareTarget(): void {
  if (window.location.pathname !== '/share') return;
  const p = new URLSearchParams(window.location.search);
  const title = (p.get('title') ?? '').trim();
  const text = (p.get('text') ?? '').trim();
  const url = (p.get('url') ?? '').trim();
  // Many apps put the link inside "text" rather than "url".
  const link = (/^https?:\/\//i.test(url) ? url : (text.match(URL_IN_TEXT) ?? title.match(URL_IN_TEXT))?.[0] ?? '').replace(/[).,;!?]+$/, '');
  const body = [title, text].filter(Boolean).join('\n').slice(0, 4000);
  write(link ? { link: link.slice(0, 4096) } : body ? { text: body } : null);
  window.history.replaceState(null, '', link ? '/#/url' : '/');
}

export function hasSharedLink(): boolean {
  return Boolean(read()?.link);
}
export function takeSharedLink(): string | null {
  const v = read();
  if (!v?.link) return null;
  write({ ...v, link: undefined });
  return v.link;
}
export function takeSharedText(): string | null {
  const v = read();
  if (!v?.text) return null;
  write({ ...v, text: undefined });
  return v.text;
}

export function registerServiceWorker(): void {
  // Never under the Vite dev server (it serves modules the worker must not cache).
  // import.meta.hot exists only there; import.meta.env.PROD is not reliable here
  // because a local .env can set NODE_ENV=development for builds too.
  if (import.meta.hot || !('serviceWorker' in navigator)) return;
  const register = () =>
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((e) => console.warn('[pwa] service worker not registered:', e));
  // The entry module can run after "load" has already fired; register either way.
  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', () => void register(), { once: true });
}

/* ------------------------------------------------------------------ */
/* Install prompt                                                       */
/* ------------------------------------------------------------------ */

/** Chrome/Edge/Samsung fire this when the app can be installed in one tap. */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

/**
 * Call once at startup. The event can fire before React mounts (the app is
 * lazy-loaded), so it is captured here and handed to the banner later.
 */
export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep Chrome's mini-infobar away; our banner replaces it
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = null;
    notify();
  });
}

export function getInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}
export function clearInstallPrompt(): void {
  deferredPrompt = null;
  notify();
}
export function onInstallStateChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** True when running as the installed app (or just installed this session). */
export function isInstalledApp(): boolean {
  return (
    installed ||
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export type InstallPlatform = 'ios' | 'android' | 'desktop-chromium' | 'mac-safari' | 'unsupported';

export function detectInstallPlatform(): InstallPlatform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch support gives it away.
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  if (isIOS) return 'ios';
  // Every major Android browser can add to the home screen from its menu.
  if (/Android/i.test(ua)) return 'android';
  if (/Edg\/|Chrome\/|Chromium\//i.test(ua) && !/OPR\//i.test(ua)) return 'desktop-chromium';
  if (/Macintosh/i.test(ua) && /Safari\//i.test(ua) && !/Chrome|Firefox/i.test(ua)) return 'mac-safari';
  return 'unsupported';
}
