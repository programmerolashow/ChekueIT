import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { UserRole } from '../../types/security';
import type { NavPage } from '../DashboardView';
import {
  ChevronRight,
  Command,
  LayoutDashboard,
  ClipboardList,
  LogIn,
  LogOut,
  MessageSquarePlus,
  Star,
  Moon,
  MoreHorizontal,
  Scan,
  Search,
  Settings,
  Sun,
} from '../ui/icons';
import { Button, cx, IconButton, Sheet } from '../ui/primitives';
import { canSee, MORE_GROUPS, NAV, NAV_GROUPS, ROLE_LABEL, SCAN_PAGES, UNDERSTAND_PAGES } from './nav';

export interface ShellUser {
  displayName: string;
  email: string | null;
  role: UserRole;
  signedIn: boolean;
}

/* ------------------------------------------------------------------ Logo */

export function LogoMark({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="9" className="fill-brand" />
      <path
        d="M21.5 11.2A7 7 0 1 0 22.6 19"
        fill="none"
        stroke="var(--brand-ink)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path d="M13 16.2l2.6 2.6 5.2-5.4" fill="none" stroke="var(--brand-ink)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Wordmark() {
  return (
    <span className="text-[17px] font-semibold tracking-tight text-nav-ink-active">
      Chekue<span className="text-brand">IT</span>
    </span>
  );
}

function Avatar({ name, className }: { name: string; className?: string }) {
  const initials =
    name
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || 'G';
  return (
    <span
      className={cx(
        'inline-flex items-center justify-center rounded-full bg-brand-soft text-brand-soft-ink font-semibold text-xs shrink-0',
        className ?? 'size-8'
      )}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

/* --------------------------------------------------------- Desktop sidebar */

export function Sidebar({
  active,
  role,
  features,
  user,
  onNavigate,
  onOpenFeedback,
  onGiveFeedback,
  onOpenPalette,
}: {
  active: NavPage;
  role: UserRole;
  features: readonly string[];
  user: ShellUser;
  onNavigate: (p: NavPage) => void;
  onOpenFeedback: () => void;
  onGiveFeedback: () => void;
  onOpenPalette: () => void;
}) {
  return (
    <aside className="hidden lg:flex lg:flex-col w-64 bg-nav border-e border-nav-line lg:fixed lg:inset-y-0 lg:start-0 lg:z-30 print:hidden">
      <div className="h-16 px-5 flex items-center gap-2.5">
        <LogoMark />
        <Wordmark />
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={onOpenPalette}
          className="w-full h-10 flex items-center gap-2.5 px-3.5 rounded-full border border-nav-line text-nav-ink hover:text-nav-ink-active hover:bg-nav-active text-[13px] transition-colors"
        >
          <Search className="size-4 shrink-0" />
          <span className="flex-1 min-w-0 truncate text-start">Search or jump to…</span>
          <kbd className="font-mono text-[11px] text-ink-faint">Ctrl K</kbd>
        </button>
      </div>

      <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
        {NAV_GROUPS.map((group) => {
          const items = group.items.map((id) => NAV[id]).filter((i) => canSee(i, features));
          if (items.length === 0) return null;
          return (
            <div key={group.label ?? 'root'}>
              {group.label && (
                <div className="px-3.5 mb-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint">{group.label}</div>
              )}
              <ul className="space-y-0.5">
                {items.map(({ id, label, Icon }) => {
                  const isActive = active === id;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => onNavigate(id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={cx(
                          'w-full h-10 flex items-center gap-3 px-3.5 rounded-full text-sm transition-colors',
                          isActive
                            ? 'bg-nav-active text-nav-ink-active font-medium'
                            : 'text-nav-ink hover:text-nav-ink-active hover:bg-nav-active/60'
                        )}
                      >
                        <Icon weight={isActive ? 'bold' : 'outline'} className={cx('size-4.5 shrink-0', isActive && 'text-brand')} />
                        <span className="truncate">{label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="px-3 py-3 border-t border-nav-line space-y-0.5">
        <button
          type="button"
          onClick={onGiveFeedback}
          className="w-full h-10 flex items-center gap-3 px-3.5 rounded-full text-sm text-nav-ink hover:text-nav-ink-active hover:bg-nav-active/60 transition-colors"
        >
          <Star className="size-4.5 shrink-0" />
          <span>Give Feedback</span>
        </button>
        <button
          type="button"
          onClick={onOpenFeedback}
          className="w-full h-10 flex items-center gap-3 px-3.5 rounded-full text-sm text-nav-ink hover:text-nav-ink-active hover:bg-nav-active/60 transition-colors"
        >
          <MessageSquarePlus className="size-4.5 shrink-0" />
          <span>Report a problem</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          aria-current={active === 'settings' ? 'page' : undefined}
          className={cx(
            'w-full flex items-center gap-3 px-2.5 py-2 rounded-2xl text-start transition-colors',
            active === 'settings' ? 'bg-nav-active' : 'hover:bg-nav-active/60'
          )}
        >
          <Avatar name={user.displayName} />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-nav-ink-active truncate">{user.displayName}</span>
            <span className="block text-xs text-ink-faint truncate">{ROLE_LABEL[role]} workspace</span>
          </span>
          <Settings weight={active === 'settings' ? 'bold' : 'outline'} className="size-4 text-ink-faint shrink-0" />
        </button>
      </div>
    </aside>
  );
}

/* -------------------------------------------------------------- Top bars */

export function TopBar({
  active,
  user,
  theme,
  onToggleTheme,
  onSignIn,
  onSignOut,
  onNavigate,
  onOpenPalette,
  notifications,
}: {
  active: NavPage;
  user: ShellUser;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onNavigate: (p: NavPage) => void;
  onOpenPalette: () => void;
  /** The bell, for signed-in accounts. */
  notifications?: ReactNode;
}) {
  const item = NAV[active];
  return (
    <header className="sticky top-0 z-40 bg-canvas/90 backdrop-blur-md border-b border-line pt-safe print:hidden">
      <div className="h-14 lg:h-16 px-4 lg:px-8 flex items-center gap-3">
        {/* Mobile: brand left. Desktop: page breadcrumb. */}
        <div className="flex items-center gap-2 lg:hidden min-w-0 flex-1">
          <LogoMark className="size-7 shrink-0" />
          <span className="text-[15px] font-semibold text-ink truncate">{active === 'dashboard' ? 'ChekueIT' : item.label}</span>
        </div>
        <div className="hidden lg:flex items-center gap-2 text-sm min-w-0 flex-1">
          <span className="text-ink-faint">Workspace</span>
          <ChevronRight className="size-3.5 text-ink-faint" />
          <span className="font-medium text-ink truncate">{item.label}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <IconButton icon={Search} label="Search (Ctrl K)" onClick={onOpenPalette} className="lg:hidden" />
          {notifications}
          <IconButton
            icon={theme === 'dark' ? Sun : Moon}
            label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={onToggleTheme}
          />
          {user.signedIn ? (
            <AccountMenu user={user} onNavigate={onNavigate} onSignOut={onSignOut} />
          ) : (
            <Button variant="primary" size="sm" icon={LogIn} onClick={onSignIn} className="ms-1">
              Sign in
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

function AccountMenu({
  user,
  onNavigate,
  onSignOut,
}: {
  user: ShellUser;
  onNavigate: (p: NavPage) => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const items = () => [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        ref.current?.querySelector<HTMLElement>('[aria-haspopup=menu]')?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const all = items();
        const at = all.indexOf(document.activeElement as HTMLElement);
        all[at < 0 ? (e.key === 'ArrowDown' ? 0 : all.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
      } else if (e.key === 'Tab') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative ms-1">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((o) => !o)}
        className="size-11 sm:size-10 inline-flex items-center justify-center rounded-full hover:bg-sunken"
      >
        <Avatar name={user.displayName} />
      </button>
      {open && (
        <div role="menu" className="dropdown-pop origin-top-right absolute end-0 mt-2 w-72 bg-surface border border-line-strong rounded-2xl p-2 z-50">
          <div className="flex items-center gap-3 px-2.5 py-2.5">
            <Avatar name={user.displayName} className="size-10" />
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink truncate">{user.displayName}</div>
              <div className="text-xs text-ink-muted truncate">{user.email}</div>
            </div>
          </div>
          <div className="px-2.5 pb-2">
            <span className="inline-flex h-6 items-center px-2.5 rounded-full bg-sunken text-xs text-ink-muted">
              {ROLE_LABEL[user.role]} access
            </span>
          </div>
          <div className="border-t border-line my-1" />
          <MenuItem
            icon={Settings}
            label="Account settings"
            onClick={() => {
              setOpen(false);
              onNavigate('settings');
            }}
          />
          <MenuItem
            icon={LogOut}
            label="Sign out"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          />
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon: Icon, label, onClick }: { icon: typeof Settings; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="w-full h-10 flex items-center gap-3 px-2.5 rounded-xl text-sm text-ink hover:bg-sunken focus-visible:bg-sunken focus:outline-none text-start"
    >
      <Icon className="size-4.5 text-ink-muted" />
      {label}
    </button>
  );
}

/* --------------------------------------------------------- Mobile tab bar */

export function BottomTabBar({
  active,
  onNavigate,
  onOpenScan,
  onOpenMore,
}: {
  active: NavPage;
  onNavigate: (p: NavPage) => void;
  onOpenScan: () => void;
  onOpenMore: () => void;
}) {
  const scanActive = SCAN_PAGES.includes(active) || UNDERSTAND_PAGES.includes(active);
  const moreActive = !scanActive && active !== 'dashboard' && active !== 'history';
  const tabs: Array<{ key: string; label: string; Icon: typeof Scan; isActive: boolean; onClick: () => void }> = [
    { key: 'home', label: 'Home', Icon: LayoutDashboard, isActive: active === 'dashboard', onClick: () => onNavigate('dashboard') },
    { key: 'scan', label: 'Verify', Icon: Scan, isActive: scanActive, onClick: onOpenScan },
    { key: 'history', label: 'History', Icon: ClipboardList, isActive: active === 'history', onClick: () => onNavigate('history') },
    { key: 'more', label: 'More', Icon: MoreHorizontal, isActive: moreActive, onClick: onOpenMore },
  ];

  return (
    <nav
      aria-label="Primary"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface/95 backdrop-blur-md border-t border-line pb-safe print:hidden"
    >
      <ul className="grid grid-cols-4 h-16">
        {tabs.map(({ key, label, Icon, isActive, onClick }) => (
          <li key={key}>
            <button
              type="button"
              onClick={onClick}
              aria-current={isActive ? 'page' : undefined}
              className={cx(
                'w-full h-full flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors',
                isActive ? 'text-ink' : 'text-ink-faint'
              )}
            >
              <span
                className={cx(
                  'h-7 w-14 rounded-full flex items-center justify-center transition-colors',
                  isActive && 'bg-brand-soft'
                )}
              >
                <Icon weight={isActive ? 'bold' : 'outline'} className={cx('size-5.5', isActive && 'text-brand-soft-ink')} />
              </span>
              {label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* ------------------------------------------------------ Mobile sheets */

function SheetLink({
  icon: Icon,
  title,
  description,
  active,
  onClick,
}: {
  icon: typeof Scan;
  title: string;
  description?: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'w-full flex items-center gap-3.5 px-3 py-3 rounded-2xl text-start transition-colors',
        active ? 'bg-brand-soft' : 'hover:bg-sunken active:bg-sunken'
      )}
    >
      <span
        className={cx(
          'size-11 rounded-full flex items-center justify-center shrink-0',
          active ? 'bg-surface text-brand' : 'bg-sunken text-ink-muted'
        )}
      >
        <Icon weight={active ? 'bold' : 'outline'} className="size-5.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink">{title}</span>
        {description && <span className="block text-[13px] text-ink-muted truncate">{description}</span>}
      </span>
      <ChevronRight className="size-4 text-ink-faint shrink-0" />
    </button>
  );
}

const SheetHeading = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-4 mb-1 px-2 text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint">{children}</h3>
);

export function ScanSheet({
  open,
  active,
  features,
  onClose,
  onNavigate,
}: {
  open: boolean;
  active: NavPage;
  features: readonly string[];
  onClose: () => void;
  onNavigate: (p: NavPage) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Verify or understand" description="Choose what you want to check.">
      <div className="space-y-1 -mx-1">
        {SCAN_PAGES.filter((id) => canSee(NAV[id], features)).map((id) => {
          const item = NAV[id];
          return (
            <SheetLink
              key={id}
              icon={item.Icon}
              title={id === 'documents' ? 'Verify a document' : item.label}
              description={item.description}
              active={active === id}
              onClick={() => {
                onClose();
                onNavigate(id);
              }}
            />
          );
        })}
      </div>
      <SheetHeading>Understand</SheetHeading>
      <div className="space-y-1 -mx-1">
        {UNDERSTAND_PAGES.map((id) => {
          const item = NAV[id];
          return (
            <SheetLink
              key={id}
              icon={item.Icon}
              title={item.label}
              description={item.description}
              active={active === id}
              onClick={() => {
                onClose();
                onNavigate(id);
              }}
            />
          );
        })}
      </div>
    </Sheet>
  );
}

export function MoreSheet({
  open,
  active,
  features,
  onClose,
  onNavigate,
  onOpenFeedback,
  onGiveFeedback,
  children,
}: {
  open: boolean;
  active: NavPage;
  features: readonly string[];
  onClose: () => void;
  onNavigate: (p: NavPage) => void;
  onOpenFeedback: () => void;
  onGiveFeedback: () => void;
  children?: ReactNode;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="More">
      {children}
      {MORE_GROUPS.map((group) => {
        const items = group.items.map((id) => NAV[id]).filter((i) => canSee(i, features));
        if (items.length === 0) return null;
        return (
          <div key={group.label}>
            <SheetHeading>{group.label}</SheetHeading>
            <div className="space-y-1 -mx-1">
              {items.map((item) => (
                <SheetLink
                  key={item.id}
                  icon={item.Icon}
                  title={item.label}
                  description={item.id === 'extension' ? 'Scam warnings in Chrome on a computer' : item.description}
                  active={active === item.id}
                  onClick={() => {
                    onClose();
                    onNavigate(item.id);
                  }}
                />
              ))}
            </div>
          </div>
        );
      })}
      <SheetHeading>Help</SheetHeading>
      <div className="space-y-1 -mx-1">
        <SheetLink
          icon={Star}
          title="Give Feedback"
          description="Rate ChekueIT and tell us what to improve"
          onClick={() => {
            onClose();
            onGiveFeedback();
          }}
        />
        <SheetLink
          icon={MessageSquarePlus}
          title="Report a problem"
          description="Report a bug or request a feature"
          onClick={() => {
            onClose();
            onOpenFeedback();
          }}
        />
      </div>
    </Sheet>
  );
}

export function KeyboardHint() {
  return (
    <span className="hidden lg:inline-flex items-center gap-1 text-xs text-ink-faint">
      <Command className="size-3.5" /> K to search
    </span>
  );
}
