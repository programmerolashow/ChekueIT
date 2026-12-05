/**
 * Public developer portal (/developers, /developers/docs/*) and status page
 * (/status). No sign-in required. Content is written from the implemented API;
 * the API reference renders src/shared/openapi.ts directly.
 */
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { cx } from '../components/ui/primitives';
import { ApiReference } from './ApiReference';
import { DOC_PAGES, DocPage, DevelopersHome } from './docs';
import { Link } from './Link';
import { usePathname } from './router';
import { StatusPage } from './StatusPage';

const SECTIONS: Array<{ title: string; slugs: string[] }> = [
  { title: 'Getting started', slugs: ['quickstart', 'authentication', 'environments'] },
  { title: 'Building', slugs: ['api-reference', 'webhooks', 'async-and-idempotency', 'errors', 'rate-limits'] },
  { title: 'Resources', slugs: ['security', 'sdks', 'guides', 'changelog'] },
];

function TopBar({ path }: { path: string }) {
  const item = (href: string, label: string, active: boolean) => (
    <Link
      href={href}
      className={cx('h-9 px-3.5 rounded-full inline-flex items-center text-[13px] font-medium', active ? 'bg-sunken text-ink' : 'text-ink-muted hover:text-ink')}
    >
      {label}
    </Link>
  );
  return (
    <header className="sticky top-0 z-20 bg-canvas/95 backdrop-blur border-b border-line">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
        <Link href="/developers" className="flex items-center gap-2 shrink-0">
          <img src="/favicon.svg" alt="" className="size-7" />
          <span className="font-semibold text-ink">ChekueIT</span>
          <span className="text-ink-faint text-sm hidden sm:inline">Developers</span>
        </Link>
        <nav className="flex items-center gap-1 overflow-x-auto scrollbar-none ml-2" aria-label="Portal">
          {item('/developers/docs/quickstart', 'Docs', path.startsWith('/developers/docs') && path !== '/developers/docs/api-reference')}
          {item('/developers/docs/api-reference', 'API reference', path === '/developers/docs/api-reference')}
          {item('/status', 'Status', path === '/status')}
        </nav>
        <a
          href="/#/integrations"
          className="ml-auto shrink-0 h-9 px-4 rounded-full bg-brand text-brand-ink text-[13px] font-medium inline-flex items-center hover:bg-brand-hover"
        >
          Dashboard
        </a>
      </div>
    </header>
  );
}

function Sidebar({ slug }: { slug: string }) {
  return (
    <nav aria-label="Documentation" className="space-y-6 text-[13px]">
      {SECTIONS.map((s) => (
        <div key={s.title}>
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint mb-2">{s.title}</div>
          <ul className="space-y-0.5">
            {s.slugs.map((sl) => (
              <li key={sl}>
                <Link
                  href={`/developers/docs/${sl}`}
                  className={cx('block px-3 py-1.5 rounded-full', sl === slug ? 'bg-sunken text-ink font-medium' : 'text-ink-muted hover:text-ink')}
                >
                  {DOC_PAGES[sl]?.title ?? sl}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Footer() {
  return (
    <footer className="border-t border-line mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-ink-muted">
        <span>© {new Date().getFullYear()} ChekueIT</span>
        <Link href="/developers/docs/quickstart" className="hover:text-ink">Docs</Link>
        <a href="/api/v1/openapi.json" className="hover:text-ink">OpenAPI spec</a>
        <Link href="/status" className="hover:text-ink">Status</Link>
        <Link href="/developers/docs/changelog" className="hover:text-ink">Changelog</Link>
        <a href="/" className="hover:text-ink">Verify something</a>
      </div>
    </footer>
  );
}

export default function PortalApp() {
  const path = usePathname();
  const docSlug = path.startsWith('/developers/docs') ? path.replace(/^\/developers\/docs\/?/, '').replace(/\/$/, '') || 'quickstart' : null;

  useEffect(() => {
    const title =
      path === '/status' ? 'Status' : docSlug ? (DOC_PAGES[docSlug]?.title ?? 'Not found') : 'Developers';
    document.title = `${title} · ChekueIT`;
  }, [path, docSlug]);

  let body: ReactNode;
  if (path === '/status') body = <StatusPage />;
  else if (docSlug === null) body = <DevelopersHome />;
  else
    body = (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 lg:grid lg:grid-cols-[220px_1fr] lg:gap-10">
        <aside className="hidden lg:block sticky top-20 self-start max-h-[calc(100dvh-6rem)] overflow-y-auto pb-6">
          <Sidebar slug={docSlug} />
        </aside>
        <main className="min-w-0">
          <details className="lg:hidden mb-6 border border-line rounded-2xl px-4 py-3">
            <summary className="text-[13px] font-medium text-ink cursor-pointer">Documentation menu</summary>
            <div className="mt-4">
              <Sidebar slug={docSlug} />
            </div>
          </details>
          {docSlug === 'api-reference' ? <ApiReference /> : <DocPage slug={docSlug} />}
        </main>
      </div>
    );

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col">
      <TopBar path={path} />
      <div className="flex-1">{body}</div>
      <Footer />
    </div>
  );
}
