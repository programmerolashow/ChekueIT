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
