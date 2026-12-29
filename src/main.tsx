import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentSession, initAuth } from './lib/auth';
import './index.css';
import { isPortalPath } from './portal/router';
import { captureInstallPrompt, captureShareTarget, registerServiceWorker } from './lib/pwa';
import { LanguageRoot } from './i18n/LanguageRoot';
import { startLanguage } from './i18n';
import { hideFromSearch } from './lib/pageMeta';
import { mountInstallBanner } from './components/shell/InstallBanner';

captureShareTarget();
registerServiceWorker();
captureInstallPrompt();
try {
  localStorage.removeItem('chekueit_guest_verifications_v1'); // left by the removed guest mode
} catch {
  // storage blocked
}
// The developer portal and status page are reference pages; don't nag there.
const languageReady = startLanguage();
if (!isPortalPath(window.location.pathname)) void languageReady.then(mountInstallBanner);

const App = lazy(() => import('./App.tsx'));
const PortalApp = lazy(() => import('./portal/PortalApp'));
const Landing = lazy(() => import('./landing/Landing'));

const root = createRoot(document.getElementById('root')!);

function ConfigError({ message }: { message: string }) {
  return (
    <main className="min-h-dvh flex items-center justify-center p-6 bg-canvas text-ink">
      <div className="max-w-md text-center">
        <h1 className="text-lg font-semibold">ChekueIT can't start</h1>
        <p className="text-sm text-ink-muted mt-2">{message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-5 h-11 px-5 rounded-full bg-brand text-brand-ink text-sm font-medium"
        >
          Try again
        </button>
      </div>
    </main>
  );
}

// Public developer portal and status page: no sign-in, no auth bootstrap.
if (isPortalPath(window.location.pathname)) {
  try {
    document.documentElement.classList.toggle('dark', localStorage.getItem('chekueit_theme_v1') === 'dark');
  } catch {
    // ignore storage errors
  }
  void languageReady.then(() => root.render(<LanguageRoot page={() => <Suspense fallback={null}><PortalApp /></Suspense>} />));
} else Promise.all([initAuth(), languageReady])
  .then(async () => {
    // Signed-out visitors always get the public landing page. The one exception
    // is a shared report link (?share=), which the app shows without an account.
    // Signed-in users get the app exactly as before.
    const isShareLink = new URLSearchParams(window.location.search).has('share');
    if (!isShareLink) {
      const session = await getCurrentSession().catch(() => null);
      if (!session) {
        if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
        root.render(<LanguageRoot page={() => <Suspense fallback={null}><Landing /></Suspense>} />);
        return;
      }
    }
    // Accounts and shared reports hold personal details.
    hideFromSearch();
    root.render(<LanguageRoot page={() => <Suspense fallback={null}><App /></Suspense>} />);
  })
  .catch((err: unknown) => {
    console.error('Startup failed:', err);
    root.render(<ConfigError message={err instanceof Error ? err.message : 'Unable to load configuration.'} />);
  });
