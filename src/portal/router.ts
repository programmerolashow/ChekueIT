import { useEffect, useState } from 'react';

/** Path-based routing for the public portal (/developers/*, /business, /issuers/*, /status, /terms, /refund-policy, /privacy). */
export function usePathname(): string {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const on = () => setPath(window.location.pathname);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return path;
}

export function go(href: string) {
  const [path, hash] = href.split('#');
  if (path !== window.location.pathname) {
    window.history.pushState(null, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }
  if (hash) document.getElementById(hash)?.scrollIntoView();
  else window.scrollTo({ top: 0 });
}

export function isPortalPath(pathname: string): boolean {
  return pathname === '/developers' || pathname.startsWith('/developers/') || pathname.startsWith('/issuers/') || ['/business', '/issuers', '/status', '/terms', '/refund-policy', '/privacy'].includes(pathname);
}
