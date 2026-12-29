import { useCallback, useEffect, useState } from 'react';
import type { NavPage } from '../components/DashboardView';

/**
 * Minimal hash router (#/history, #/reports ...). Gives every screen a real
 * history entry so the Android back gesture / browser back button move between
 * screens instead of leaving the app, and makes pages linkable. `?share=` links
 * keep working because they live in the query string, not the hash.
 */
export const NAV_PAGES: NavPage[] = [
  'dashboard',
  'documents',
  'qr',
  'url',
  'identity',
  'community',
  'extension',
  'security',
  'agreements',
  'history',
  'reports',
  'organization',
  'integrations',
  'audit',
  'admin',
  'billing',
  'support',
  'settings',
];

function readHash(): NavPage {
  const raw = window.location.hash.replace(/^#\/?/, '').split(/[?/]/)[0];
  return (NAV_PAGES as string[]).includes(raw) ? (raw as NavPage) : 'dashboard';
}

export function useHashRoute(initial?: NavPage): [NavPage, (page: NavPage, opts?: { replace?: boolean }) => void] {
  const [page, setPage] = useState<NavPage>(() => (window.location.hash ? readHash() : initial ?? 'dashboard'));

  useEffect(() => {
    const onHash = () => {
      setPage(readHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((next: NavPage, opts?: { replace?: boolean }) => {
    const target = `#/${next}`;
    if (window.location.hash === target) {
      setPage(next);
      return;
    }
    if (opts?.replace) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${target}`);
      setPage(next);
      window.scrollTo({ top: 0 });
    } else {
      window.location.hash = target;
    }
  }, []);

  return [page, navigate];
}

/** Path segments after the page: #/integrations/webhooks/whk_1 gives ['webhooks', 'whk_1']. */
function readSegments(page: NavPage): string[] {
  const [first, ...rest] = window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  return first === page ? rest.filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } }) : [];
}

/** Address of a section inside a page, for links and copy buttons. */
export function sectionHref(page: NavPage, ...segments: string[]): string {
  return `#/${[page, ...segments.map(encodeURIComponent)].join('/')}`;
}

/**
 * Section inside a page (#/organization/team). Every section is linkable,
 * survives a refresh and works with the back button.
 */
export function useSection(page: NavPage): [string[], (...segments: string[]) => void] {
  const [segments, setSegments] = useState<string[]>(() => readSegments(page));
  useEffect(() => {
    const onHash = () => setSegments(readSegments(page));
    window.addEventListener('hashchange', onHash);
    onHash();
    return () => window.removeEventListener('hashchange', onHash);
  }, [page]);
  const open = useCallback((...next: string[]) => {
    window.location.hash = sectionHref(page, ...next);
  }, [page]);
  return [segments, open];
}
