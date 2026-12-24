import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { UnifiedVerificationRecord } from '../../types/security';
import type { NavPage } from '../DashboardView';
import { RiskScorePill } from '../StatusBadge';
import { LogIn, LogOut, MessageSquarePlus, Star, Moon, Search, Sun, type IconComponent } from '../ui/icons';
import { cx } from '../ui/primitives';
import { canSee, NAV } from './nav';

type PaletteItem =
  | { kind: 'page'; id: string; label: string; hint: string; Icon: IconComponent; run: () => void }
  | { kind: 'action'; id: string; label: string; hint: string; Icon: IconComponent; run: () => void }
  | { kind: 'record'; id: string; label: string; hint: string; record: UnifiedVerificationRecord; run: () => void };

/**
 * Global command palette (Ctrl/⌘ K). Jump to any screen, run common actions,
 * or open a past verification by reference ID / subject. Full-screen on phones,
 * floating panel on desktop.
 */
export function CommandPalette({
  open,
  onClose,
  features,
  records,
  theme,
  signedIn,
  onNavigate,
  onOpenRecord,
  onToggleTheme,
  onOpenFeedback,
  onGiveFeedback,
  onSignIn,
  onSignOut,
}: {
  open: boolean;
  onClose: () => void;
  features: readonly string[];
  records: UnifiedVerificationRecord[];
  theme: 'light' | 'dark';
  signedIn: boolean;
  onNavigate: (p: NavPage) => void;
  onOpenRecord: (r: UnifiedVerificationRecord) => void;
  onToggleTheme: () => void;
  onOpenFeedback: () => void;
  onGiveFeedback: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(0);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const match = (...fields: string[]) => !q || fields.some((f) => f.toLowerCase().includes(q));
    const done = (fn: () => void) => () => {
      onClose();
      fn();
    };

    const pages: PaletteItem[] = Object.values(NAV)
      .filter((n) => canSee(n, features) && match(n.label, n.description, n.id))
      .map((n) => ({ kind: 'page', id: `page:${n.id}`, label: n.label, hint: n.description, Icon: n.Icon, run: done(() => onNavigate(n.id)) }));

    const actions: PaletteItem[] = (
      [
        {
          kind: 'action',
          id: 'act:theme',
          label: theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
          hint: 'Appearance',
          Icon: theme === 'dark' ? Sun : Moon,
          run: done(onToggleTheme),
        },
        ...(signedIn ? [{ kind: 'action', id: 'act:rate', label: 'Give Feedback', hint: 'Rate ChekueIT', Icon: Star, run: done(onGiveFeedback) }] : []),
        { kind: 'action', id: 'act:feedback', label: 'Report a problem', hint: 'Bug report or feature request', Icon: MessageSquarePlus, run: done(onOpenFeedback) },
        signedIn
          ? { kind: 'action', id: 'act:signout', label: 'Sign out', hint: 'End this session', Icon: LogOut, run: done(onSignOut) }
          : { kind: 'action', id: 'act:signin', label: 'Sign in with Google', hint: 'Sync history across devices', Icon: LogIn, run: done(onSignIn) },
      ] as PaletteItem[]
    ).filter((a) => match(a.label, a.hint));

    const recs: PaletteItem[] = q
      ? records
          .filter((r) => match(r.referenceId, r.subjectTitle, r.verificationStatus, r.type))
          .slice(0, 8)
          .map((r) => ({
            kind: 'record',
            id: `rec:${r.id}`,
            label: r.subjectTitle,
            hint: `${r.referenceId} · ${r.type.toUpperCase()}`,
            record: r,
            run: done(() => onOpenRecord(r)),
          }))
      : [];

    return [...recs, ...pages, ...actions];
  }, [query, features, records, theme, signedIn, onClose, onNavigate, onOpenRecord, onToggleTheme, onOpenFeedback, onGiveFeedback, onSignIn, onSignOut]);

  useEffect(() => {
    setCursor((c) => Math.min(c, Math.max(0, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => (c + 1) % Math.max(1, items.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => (c - 1 + items.length) % Math.max(1, items.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[cursor]?.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  let lastKind: PaletteItem['kind'] | null = null;
  const sectionLabel: Record<PaletteItem['kind'], string> = { record: 'Verifications', page: 'Go to', action: 'Actions' };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex sm:items-start sm:justify-center sm:pt-[12vh] print:hidden" onKeyDown={onKeyDown}>
      <div className="absolute inset-0 bg-black/45 hidden sm:block" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="relative flex flex-col w-full h-dvh sm:h-auto sm:max-h-[70vh] sm:max-w-xl bg-surface sm:border sm:border-line sm:rounded-2xl overflow-hidden pt-safe sm:pt-0"
      >
        <div className="flex items-center gap-3 px-4 h-14 border-b border-line shrink-0">
          <Search className="size-5 text-ink-faint shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            placeholder="Search pages, actions or a reference ID…"
            aria-label="Search"
            aria-controls="palette-list"
            aria-activedescendant={items[cursor] ? `palette-${items[cursor].id}` : undefined}
            className="flex-1 bg-transparent text-base sm:text-[15px] text-ink placeholder:text-ink-faint focus:outline-none"
          />
          <button type="button" onClick={onClose} className="text-sm font-medium text-brand sm:hidden">
            Cancel
          </button>
          <kbd className="hidden sm:inline font-mono text-[11px] text-ink-faint border border-line rounded-md px-1.5 py-0.5">Esc</kbd>
        </div>

        <ul id="palette-list" ref={listRef} role="listbox" className="flex-1 overflow-y-auto p-2 overscroll-contain">
          {items.length === 0 && <li className="px-3 py-10 text-center text-sm text-ink-muted">No results for “{query}”.</li>}
          {items.map((item, index) => {
            const header = item.kind !== lastKind ? sectionLabel[item.kind] : null;
            lastKind = item.kind;
            const selected = index === cursor;
            return (
              <li key={item.id} role="presentation">
                {header && <div className="px-3 pt-3 pb-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint">{header}</div>}
                <div
                  id={`palette-${item.id}`}
                  role="option"
                  aria-selected={selected}
                  data-index={index}
                  onMouseMove={() => setCursor(index)}
                  onClick={item.run}
                  className={cx('flex items-center gap-3 px-3 h-12 rounded-xl cursor-pointer', selected && 'bg-sunken')}
                >
                  {item.kind === 'record' ? (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-ink truncate">{item.label}</span>
                        <span className="block text-xs text-ink-faint font-mono truncate">{item.hint}</span>
                      </span>
                      <RiskScorePill score={item.record.riskScore} classification={item.record.riskClassification} compact />
                    </>
                  ) : (
                    <>
                      <item.Icon weight={selected ? 'bold' : 'outline'} className="size-4.5 text-ink-muted shrink-0" />
                      <span className="text-sm text-ink truncate">{item.label}</span>
                      <span className="ml-auto text-xs text-ink-faint truncate hidden sm:block">{item.hint}</span>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body
  );
}
