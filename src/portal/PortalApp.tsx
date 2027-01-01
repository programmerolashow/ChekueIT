/**
 * Public developer portal (/developers, /developers/docs/*) and status page
 * (/status). No sign-in required. Content is written from the implemented API;
 * the API reference renders src/shared/openapi.ts directly.
 */
import { LanguageMenu } from '../components/settings/LanguagePicker';
import type { ReactNode } from 'react';
import { useEffect, useSyncExternalStore } from 'react';
import { currentLanguage, subscribeLanguage } from '../i18n';
import { setPageMeta } from '../lib/pageMeta';
import { cx } from '../components/ui/primitives';
import { ChevronDown } from '../components/ui/icons';
import { ApiReference } from './ApiReference';
import { BusinessPage } from './BusinessPage';
import { DOC_PAGES, DocPage, DevelopersHome } from './docs';
import { IssuerPage, IssuerSearchPage } from './IssuerPages';
import { Link } from './Link';
import { usePathname } from './router';
import { PrivacyPage, RefundPage, TermsPage } from './LegalPages';
import { PricingPage } from './PricingPage';
import { StatusPage } from './StatusPage';
import { SupportPage } from './SupportPage';

/** Standalone pages (everything that is not a documentation article). */
const PAGES: Record<string, { title: string; description: string; render: () => ReactNode }> = {
  '/status': { title: 'Status', description: 'Live status of the ChekueIT website, checks and API.', render: () => <StatusPage /> },
  '/developers/pricing': { title: 'Pricing and limits', description: 'ChekueIT API plans, prices and request limits.', render: () => <PricingPage /> },
  '/developers/support': { title: 'Support', description: 'Get help with ChekueIT, its API or your account.', render: () => <SupportPage /> },
  '/business': { title: 'For organisations', description: 'Check links and documents as a team, and let anyone confirm the certificates, receipts and letters your organisation issues.', render: () => <BusinessPage /> },
  '/issuers': { title: 'Check a certificate', description: 'Check whether a certificate, receipt or letter was really issued by an organisation verified on ChekueIT.', render: () => <IssuerSearchPage /> },
  '/terms': { title: 'Terms of service', description: 'The rules for using ChekueIT, its website, browser extension and API.', render: () => <TermsPage /> },
  '/refund-policy': { title: 'Refund policy', description: 'When you can get your money back for a ChekueIT plan, and how to ask.', render: () => <RefundPage /> },
  '/privacy': { title: 'Privacy policy', description: 'What ChekueIT collects, why, who it is shared with and the choices you have.', render: () => <PrivacyPage /> },
};

const SECTIONS: Array<{ title: string; slugs: string[] }> = [
  { title: 'Getting started', slugs: ['quickstart', 'authentication', 'environments'] },
  { title: 'Building', slugs: ['api-reference', 'webhooks', 'async-and-idempotency', 'errors', 'troubleshooting', 'rate-limits'] },
  { title: 'Resources', slugs: ['security', 'sdks', 'guides', 'versioning', 'changelog'] },
];

function TopBar({ path }: { path: string }) {
  const items: Array<[string, string, boolean]> = [
    ['/developers/docs/quickstart', 'Docs', path.startsWith('/developers/docs') && path !== '/developers/docs/api-reference'],
    ['/developers/docs/api-reference', 'API reference', path === '/developers/docs/api-reference'],
    ['/developers/pricing', 'Pricing', path === '/developers/pricing'],
    ['/developers/support', 'Support', path === '/developers/support'],
    ['/status', 'Status', path === '/status'],
  ];
  const item = ([href, label, active]: [string, string, boolean], mobile = false) => (
    <Link
      key={href}
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'rounded-full inline-flex items-center justify-center font-medium whitespace-nowrap',
        mobile ? 'h-9 px-3 text-[13px] flex-1' : 'h-9 px-3.5 text-[13px]',
        active ? 'bg-sunken text-ink' : 'text-ink-muted hover:text-ink'
      )}
    >
      {label}
    </Link>
  );
  return (
    <header className="sticky top-0 z-20 bg-canvas/95 backdrop-blur border-b border-line pt-[env(safe-area-inset-top)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
        <Link href="/developers" className="flex items-center gap-2 shrink-0 min-w-0">
          <img src="/favicon.svg" alt="" className="size-7" />
          <span className="font-semibold text-ink">ChekueIT</span>
          <span className="text-ink-faint text-sm hidden min-[400px]:inline">Developers</span>
        </Link>
        <nav className="hidden sm:flex items-center gap-1 ms-2" aria-label="Portal">
          {items.map((i) => item(i))}
        </nav>
        <div className="ms-auto hidden sm:block"><LanguageMenu /></div>
        <a
          href="/#/integrations"
          className="shrink-0 h-9 px-4 rounded-full bg-brand text-brand-ink text-[13px] font-medium inline-flex items-center hover:bg-brand-hover"
        >
          Dashboard
        </a>
      </div>
      <nav className="sm:hidden flex items-center gap-1 px-2 pb-2 overflow-x-auto scrollbar-none" aria-label="Portal">
        {items.map((i) => item(i, true))}
      </nav>
    </header>
  );
}

/** Header for pages meant for the public, not developers. */
function PublicBar() {
  return (
    <header className="sticky top-0 z-20 bg-canvas/95 backdrop-blur border-b border-line pt-[env(safe-area-inset-top)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-2">
        <a href="/" className="flex items-center gap-2 shrink-0">
          <img src="/favicon.svg" alt="" className="size-7" />
          <span className="font-semibold text-ink">ChekueIT</span>
        </a>
        <Link href="/issuers" className="ms-auto h-9 px-3.5 rounded-full text-[13px] font-medium text-ink-muted hover:text-ink inline-flex items-center">Find an issuer</Link>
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
        <Link href="/developers/pricing" className="hover:text-ink">Pricing</Link>
        <Link href="/developers/support" className="hover:text-ink">Support</Link>
        <Link href="/status" className="hover:text-ink">Status</Link>
        <Link href="/developers/docs/changelog" className="hover:text-ink">Changelog</Link>
        <Link href="/terms" className="hover:text-ink">Terms</Link>
        <Link href="/refund-policy" className="hover:text-ink">Refunds</Link>
        <Link href="/privacy" className="hover:text-ink">Privacy</Link>
        <Link href="/business" className="hover:text-ink">For organisations</Link>
        <Link href="/issuers" className="hover:text-ink">Check a certificate</Link>
        <a href="/" className="hover:text-ink">Verify something</a>
      </div>
    </footer>
  );
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export default function PortalApp() {
  const path = usePathname().replace(/(.)\/$/, '$1');
  const language = useSyncExternalStore(subscribeLanguage, currentLanguage);
  const issuerId = path.startsWith('/issuers/') ? decodeURIComponentSafe(path.slice('/issuers/'.length)) : null;
  const docSlug = path.startsWith('/developers/docs') ? path.replace(/^\/developers\/docs\/?/, '').replace(/\/$/, '') || 'quickstart' : null;

  useEffect(() => {
    if (issuerId) return; // the issuer page sets its own title
    const page = PAGES[path];
    const doc = docSlug ? DOC_PAGES[docSlug] : undefined;
    const known = page ?? doc ?? (path === '/developers' ? { title: 'Developers' } : null);
    setPageMeta({
      title: known?.title ?? 'Not found',
      suffix: true,
      description: page?.description ?? 'Documentation for the ChekueIT API: check links, QR codes and documents from your own product.',
      path: path === '/developers/docs' ? '/developers/docs/quickstart' : path,
      index: known !== null,
    });
  }, [path, docSlug, issuerId, language]);

  let body: ReactNode;
  if (PAGES[path]) body = PAGES[path].render();
  else if (issuerId) body = <IssuerPage key={issuerId} id={issuerId} />;
  else if (docSlug === null) body = <DevelopersHome />;
  else
    body = (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
        <aside className="hidden lg:block sticky top-20 self-start max-h-[calc(100dvh-6rem)] overflow-y-auto pb-6">
          <Sidebar slug={docSlug} />
        </aside>
        <main className="min-w-0">
          <details className="group lg:hidden mb-6 border border-line rounded-2xl bg-surface">
            <summary className="h-12 px-4 flex items-center justify-between text-[14px] font-medium text-ink cursor-pointer select-none">
              Documentation menu
              <ChevronDown className="size-4 text-ink-faint transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-4 pb-4">
              <Sidebar slug={docSlug} />
            </div>
          </details>
          {docSlug === 'api-reference' ? <ApiReference /> : <DocPage slug={docSlug} />}
        </main>
      </div>
    );

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col">
      {path === '/issuers' || path === '/business' || issuerId ? <PublicBar /> : <TopBar path={path} />}
      <div className="flex-1">{body}</div>
      <Footer />
    </div>
  );
}
