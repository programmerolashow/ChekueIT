import { tLong } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { relativeTime } from '../../lib/clipboard';
import type { AppNotification } from '../../lib/storageService';
import { NAV_PAGES } from '../../lib/router';
import { useNotifications } from '../../lib/useNotifications';
import type { NavPage } from '../DashboardView';
import { Bell, Building2, Chart, MessageSquarePlus, ShieldAlert, Users, Wallet, X, type IconComponent } from '../ui/icons';
import { Button, cx, IconButton } from '../ui/primitives';

const ICON: Record<AppNotification['kind'], IconComponent> = {
  scam_report: ShieldAlert,
  announcement: Bell,
  report_update: Users,
  organization: Building2,
  billing: Wallet,
  usage: Chart,
  support: MessageSquarePlus,
};

function KindIcon({ n, className }: { n: AppNotification; className: string }) {
  const Icon = ICON[n.kind] ?? Bell;
  return <Icon weight="bold" className={cx('shrink-0', n.kind === 'scam_report' ? 'text-risk-critical-ink' : 'text-brand', className)} />;
}

const pageOf = (n: AppNotification): NavPage | null => ((NAV_PAGES as string[]).includes((n.page ?? '').split('/')[0]) ? ((n.page ?? '').split('/')[0] as NavPage) : null);

function Details({ n, clamp }: { n: AppNotification; clamp?: boolean }) {
  return (
    <>
      {n.subject && (
        <p className="text-[13px] text-ink mt-0.5 line-clamp-2 wrap-anywhere">
          {n.subject.label}: <span className="font-mono">{n.subject.value}</span>
        </p>
      )}
      {n.body && <p className={cx('text-[13px] text-ink-muted mt-0.5 wrap-anywhere whitespace-pre-line', clamp && 'line-clamp-3')}>{tLong(n.body)}</p>}
    </>
  );
}

/** Bell in the top bar: unread count, the list, and a banner when a new scam alert arrives. */
export function NotificationBell({ uid, holdPopup, onOpenPage }: { uid: string; holdPopup: boolean; onOpenPage: (page: NavPage) => void }) {
  const { items, unread, popup, error, dismissPopup, markAllRead, reload } = useNotifications(uid);
  const [open, setOpen] = useState(false);
  /** Items that were unread when the list was opened keep their dot until it closes. */
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLDivElement>(null);

  // Opening the list marks everything read, including anything that arrives while it is open.
  useEffect(() => {
    if (!open || !unread) return;
    setFresh((prev) => new Set([...prev, ...items.filter((n) => n.unread).map((n) => n.id)]));
    markAllRead();
  }, [open, unread, items, markAllRead]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      ref.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    if (!open) {
      dismissPopup();
      setFresh(new Set());
      void reload();
    }
    setOpen(!open);
  };
  const openFromPopup = () => {
    dismissPopup();
    setFresh(new Set());
    setOpen(true);
  };
  const openPage = (n: AppNotification, page: NavPage) => {
    setOpen(false);
    if (n.page?.includes('/')) window.location.hash = `#/${n.page}`; // one complaint, not just its page
    else onOpenPage(page);
  };

  return (
    // Below sm the list spans the top bar, so it never runs off a narrow screen.
    <div ref={ref} className="sm:relative">
      <div className="relative">
        <IconButton
          icon={Bell}
          label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          active={open}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggle}
        />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0.5 start-1/2 ms-0.5 min-w-4 h-4 px-1 rounded-full bg-risk-critical text-white text-[10px] leading-none font-semibold tabular-nums inline-flex items-center justify-center"
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute inset-x-3 top-full mt-1 sm:inset-x-auto sm:end-0 sm:mt-2 sm:w-96 max-h-[min(32rem,calc(100dvh-6rem))] flex flex-col bg-surface border border-line rounded-2xl z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-line text-[15px] font-semibold text-ink">Notifications</div>
          {items.length === 0 ? (
            <div className="px-6 py-10 text-center text-[13px] text-ink-muted">
              {error ? (
                <>
                  <p>Notifications couldn't be loaded.</p>
                  <Button size="sm" className="mt-3" onClick={() => void reload()}>Try again</Button>
                </>
              ) : (
                <p>Nothing yet. Scam alerts, updates about your account and news from ChekueIT appear here.</p>
              )}
            </div>
          ) : (
            <ul className="overflow-y-auto divide-y divide-line">
              {items.map((n) => {
                const page = pageOf(n);
                const Row = page ? 'button' : 'div';
                return (
                <li key={n.id}>
                  <Row
                    {...(page ? { type: 'button' as const, onClick: () => openPage(n, page) } : {})}
                    className={cx('w-full text-start px-4 py-3 flex gap-3', page && 'hover:bg-sunken transition-colors', fresh.has(n.id) && 'bg-brand-soft/50')}
                  >
                    <KindIcon n={n} className="size-5 mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2">
                        <span className="text-sm font-medium text-ink wrap-anywhere">{n.title}</span>
                        {fresh.has(n.id) && <span className="size-2 rounded-full bg-brand shrink-0 mt-1.5" aria-label="New" role="img" />}
                      </span>
                      <Details n={n} />
                      <span className="block text-xs text-ink-faint mt-1">{relativeTime(n.createdAtIso)}</span>
                    </span>
                  </Row>
                </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {popup && !holdPopup && (
        <ScamBanner key={popup.id} n={popup} more={items.filter((n) => n.kind === 'scam_report' && n.unread && n.id !== popup.id).length} onOpen={openFromPopup} onDismiss={dismissPopup} />
      )}
    </div>
  );
}

/**
 * Across the top of whatever page the person is on, above open dialogs, until
 * they close it. Rendered on <body>: the top bar's blur would otherwise trap a
 * fixed element inside it.
 */
function ScamBanner({ n, more, onOpen, onDismiss }: { n: AppNotification; more: number; onOpen: () => void; onDismiss: () => void }) {
  return createPortal(
    <div
      role="alert"
      className="fixed top-[calc(4.5rem+env(safe-area-inset-top))] inset-x-3 sm:inset-x-6 mx-auto max-w-3xl z-[65] bg-surface border border-risk-critical rounded-2xl p-4 flex items-start gap-3 print:hidden"
    >
      <KindIcon n={n} className="size-6" />
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink wrap-anywhere">{n.title}</p>
          <Details n={n} clamp />
        </div>
        <Button size="sm" variant="primary" className="mt-3 sm:mt-0 shrink-0" onClick={onOpen}>
          {more > 0 ? `View (${more} more)` : 'View'}
        </Button>
      </div>
      <IconButton icon={X} size="sm" label="Dismiss scam alert" onClick={onDismiss} className="-mt-1 -me-1" />
    </div>,
    document.body
  );
}
