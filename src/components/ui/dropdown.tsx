/**
 * Every dropdown in the app: Select, DateInput and SuggestInput.
 *
 * They take the same props and give the same onChange event as the browser's
 * own controls, so pages use them like <select> and <input>. The open part is
 * drawn at the end of the page, above dialogs, so nothing can cut it off.
 */
import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
  type SyntheticEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { dateLocale } from '../../i18n';
import { CONTROL, cx } from './base';
import { Calendar, Check, ChevronDown, ChevronRight, Search } from './icons';

/* ----------------------------------------------------------------- Popup */

const GAP = 6;
const EDGE = 8;
const CLOSE_MS = 110;

interface Place { left: number; top?: number; bottom?: number; width: number; maxHeight: number }

/** Below the control, or above it when there is more room there. Always inside the screen. */
function placeFor(anchor: HTMLElement, minWidth: number, maxWidth: number, wanted: number, needed: number): Place {
  const r = anchor.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(r.width, minWidth), maxWidth, vw - EDGE * 2);
  const left = Math.min(Math.max(r.left, EDGE), vw - width - EDGE);
  const below = vh - r.bottom - GAP - EDGE;
  const above = r.top - GAP - EDGE;
  const up = below < needed && above > below;
  const maxHeight = Math.max(Math.min(wanted, up ? above : below), 120);
  return up ? { left, width, maxHeight, bottom: vh - r.top + GAP } : { left, width, maxHeight, top: r.bottom + GAP };
}

/** React events cross portals: without this, a click here would also reach the dialog or card behind. */
const stay = (e: SyntheticEvent) => e.stopPropagation();

function Popup({
  open,
  anchor,
  popup,
  onClose,
  minWidth = 176,
  maxWidth = 640,
  wanted = 320,
  needed = 240,
  children,
}: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  popup: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  minWidth?: number;
  maxWidth?: number;
  wanted?: number;
  /** With less room than this below, it opens above instead. */
  needed?: number;
  children: ReactNode;
}) {
  const [place, setPlace] = useState<Place | null>(null);
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);

  // Stays a moment after closing so it can fade out.
  useEffect(() => {
    if (open || !shown) return;
    const id = setTimeout(() => setShown(false), CLOSE_MS);
    return () => clearTimeout(id);
  }, [open, shown]);

  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const el = anchor.current;
    const move = (e?: Event) => {
      if (e?.target instanceof Node && popup.current?.contains(e.target)) return; // its own list scrolling
      setPlace(placeFor(el, minWidth, maxWidth, wanted, needed));
    };
    move();
    const outside = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!el.contains(at) && !popup.current?.contains(at)) closeRef.current();
    };
    window.addEventListener('scroll', move, true);
    window.addEventListener('resize', move);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('scroll', move, true);
      window.removeEventListener('resize', move);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open, anchor, popup, minWidth, maxWidth, wanted, needed]);

  if (!shown || !place) return null;
  return createPortal(
    <div
      ref={popup}
      style={{ ...place }}
      data-closing={open ? undefined : ''}
      onClick={stay}
      onMouseDown={stay}
      onPointerDown={stay}
      className={cx(
        'dropdown-pop fixed z-[100] flex flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-ink print:hidden',
        place.top === undefined ? 'origin-bottom' : 'origin-top',
        !open && 'pointer-events-none'
      )}
    >
      {children}
    </div>,
    document.body
  );
}

/** Gives a page the event it would get from the browser's own control. */
function send<T>(onChange: ((e: ChangeEvent<T>) => void) | undefined, value: string, id?: string, name?: string) {
  const target = { value, id: id ?? '', name: name ?? '' };
  onChange?.({ target, currentTarget: target } as unknown as ChangeEvent<T>);
}

/* ---------------------------------------------------------------- Select */

interface Option { value: string; label: string; disabled: boolean; group?: string; lang?: string; translate?: 'yes' | 'no' }

const textOf = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : '';

function readOptions(children: ReactNode, group?: string): Option[] {
  return Children.toArray(children).flatMap((c): Option[] => {
    if (!isValidElement<{ value?: unknown; label?: string; disabled?: boolean; lang?: string; translate?: 'yes' | 'no'; children?: ReactNode }>(c)) return [];
    const p = c.props;
    if (c.type === 'optgroup') return readOptions(p.children, p.label);
    if (c.type === Fragment) return readOptions(p.children, group);
    if (c.type !== 'option') return [];
    const label = textOf(p.children) || p.label || '';
    return [{ value: p.value === undefined ? label : String(p.value), label, disabled: !!p.disabled, group, lang: p.lang, translate: p.translate }];
  });
}

/** Lower case, without accents or the invisible marks around right-to-left text. */
const plain = (s: string) => s.normalize('NFD').replace(/[\p{M}\u200E\u200F\u2066-\u2069]/gu, '').toLowerCase();

/** Longer lists get a search box. */
const SEARCH_FROM = 10;

export function Select({ className, children, value, defaultValue, onChange, disabled, id, name, required: _required, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [isOpen, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [own, setOwn] = useState(String(defaultValue ?? ''));

  const options = readOptions(children);
  const current = value === undefined ? own : String(value);
  const selected = options.find((o) => o.value === current) ?? options[0];
  const searchable = options.length >= SEARCH_FROM;
  const open = isOpen && !disabled;
  const q = plain(query.trim());
  const shown = searchable && q ? options.filter((o) => plain(`${o.label} ${o.group ?? ''}`).includes(q) || plain(o.value) === q) : options;
  const at = Math.min(cursor, Math.max(shown.length - 1, 0));

  const show = () => {
    if (disabled) return;
    setQuery('');
    setCursor(Math.max(options.findIndex((o) => o === selected), 0));
    setOpen(true);
  };
  const close = useCallback((back = true) => {
    setOpen(false);
    if (back) trigger.current?.focus({ preventScroll: true });
  }, []);
  const pick = (o: Option | undefined) => {
    if (!o || o.disabled) return;
    close();
    if (o.value === current) return;
    setOwn(o.value);
    send(onChange, o.value, id, name);
  };

  // The search box takes the focus, except on touch screens, where the keyboard would cover the list.
  useEffect(() => {
    if (open && searchable && window.matchMedia('(hover: hover)').matches) search.current?.focus({ preventScroll: true });
  }, [open, searchable]);

  // Keep the highlighted option in view.
  useLayoutEffect(() => {
    if (!open) return;
    const show = () => {
      const box = list.current;
      const el = box?.querySelector<HTMLElement>('[data-active]');
      if (!box || !el) return;
      if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop - 8;
      else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 8;
    };
    show();
    const id = requestAnimationFrame(show); // the first time, the popup is placed after this runs
    return () => cancelAnimationFrame(id);
  }, [open, at, q]);

  const step = (from: number, by: number) => {
    for (let i = from + by; i >= 0 && i < shown.length; i += by) if (!shown[i].disabled) return i;
    return from;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const inSearch = e.target === search.current;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        show();
        return;
      }
    } else {
      const go = (i: number) => {
        e.preventDefault();
        setCursor(i);
      };
      if (e.key === 'ArrowDown') return go(step(at, 1));
      if (e.key === 'ArrowUp') return go(step(at, -1));
      if (e.key === 'PageDown') return go(step(Math.min(at + 7, shown.length), -1));
      if (e.key === 'PageUp') return go(step(Math.max(at - 7, -1), 1));
      if (e.key === 'Home' && !inSearch) return go(step(-1, 1));
      if (e.key === 'End' && !inSearch) return go(step(shown.length, -1));
      if (e.key === 'Enter' || (e.key === ' ' && !inSearch)) {
        e.preventDefault();
        pick(shown[at]);
        return;
      }
      if (e.key === 'Escape') {
        // Closes this list only, not the dialog around it.
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === 'Tab') {
        e.stopPropagation();
        close(); // focus is back on the control, and Tab moves on from there
        return;
      }
    }
    // Typing jumps to an option, as in the browser's own list.
    if (!inSearch && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (searchable) {
        if (!open) show();
        setQuery((open ? query : '') + e.key);
        setCursor(0);
        e.preventDefault();
        search.current?.focus();
        return;
      }
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + plain(e.key), at: now };
      const found = options.findIndex((o) => !o.disabled && plain(o.label).startsWith(typed.current.text));
      if (found < 0) return;
      if (!open) show();
      setCursor(found);
    }
  };

  const optionId = (i: number) => `${listId}-${i}`;
  const active = open && shown[at] ? optionId(at) : undefined;
  let group: string | undefined;

  return (
    <div className="relative min-w-0">
      <button
        {...(rest as object)}
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={searchable ? undefined : active}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKeyDown}
        className={cx(
          CONTROL,
          'h-11 sm:h-10 ps-3.5 pe-9 text-sm text-start cursor-pointer hover:border-ink-faint disabled:cursor-not-allowed disabled:hover:border-line-strong',
          open && 'border-brand ring-2 ring-brand/20',
          rest['aria-invalid'] ? 'border-risk-critical' : '',
          className
        )}
      >
        <span className={cx('block truncate', selected?.value === '' && 'text-ink-muted')} lang={selected?.lang} translate={selected?.translate}>
          {selected?.label ?? ''}
        </span>
      </button>
      <ChevronDown className={cx('size-4 text-ink-faint absolute end-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform', open && 'rotate-180')} />
      {name && <input type="hidden" name={name} value={current} />}

      <Popup open={open} anchor={trigger} popup={popup} onClose={() => close(false)} minWidth={searchable ? 240 : 176}>
        {searchable && (
          <div className="relative shrink-0 border-b border-line">
            <Search className="size-4 text-ink-faint absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={search}
              type="text"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={active}
              aria-label="Search"
              placeholder="Search"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(0);
              }}
              onKeyDown={onKeyDown}
              className="w-full h-11 bg-transparent ps-10 pe-3.5 text-base sm:text-sm text-ink placeholder:text-ink-faint focus:outline-none"
            />
          </div>
        )}
        <div ref={list} id={listId} role="listbox" aria-label={rest['aria-label']} className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain p-1.5">
          {shown.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-ink-muted">No matches</p>}
          {shown.map((o, i) => {
            const heading = o.group !== group ? o.group : undefined;
            group = o.group;
            const chosen = o === selected;
            return (
              <Fragment key={`${o.value}-${i}`}>
                {heading && <div role="presentation" className="px-3 pt-2.5 pb-1 text-xs font-medium text-ink-faint">{heading}</div>}
                <div
                  id={optionId(i)}
                  role="option"
                  aria-selected={chosen}
                  aria-disabled={o.disabled || undefined}
                  data-active={i === at ? '' : undefined}
                  onPointerMove={() => !o.disabled && i !== at && setCursor(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(o)}
                  className={cx(
                    'flex items-center gap-2.5 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl text-sm select-none',
                    o.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
                    chosen ? 'bg-brand-soft text-brand-soft-ink font-medium' : 'text-ink',
                    i === at && !o.disabled && (chosen ? 'ring-1 ring-inset ring-brand/40' : 'bg-sunken')
                  )}
                >
                  <span className="flex-1 min-w-0 wrap-break-word" lang={o.lang} translate={o.translate}>{o.label}</span>
                  {chosen && <Check weight="bold" className="size-4 shrink-0" />}
                </div>
              </Fragment>
            );
          })}
        </div>
      </Popup>
    </div>
  );
}

/* ------------------------------------------------------------- Suggestions */

/** A text box that offers suggestions. Anything can still be typed. */
export function SuggestInput({ suggestions, className, value, onChange, id, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value'> & { suggestions: string[]; value: string }) {
  const listId = useId();
  const box = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const q = plain(value.trim());
  // A finished choice shows the whole list again, so it can be swapped.
  const shown = suggestions.some((s) => plain(s) === q) ? suggestions : suggestions.filter((s) => plain(s).includes(q));
  const visible = open && shown.length > 0;
  const pick = (s: string) => {
    send(onChange, s, id, rest.name);
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!visible) {
        setOpen(true);
        setAt(0);
      } else setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === 'Enter' && visible && shown[at]) {
      e.preventDefault();
      pick(shown[at]);
    } else if (e.key === 'Escape' && visible) {
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Tab') setOpen(false);
  };
  return (
    <>
      <input
        {...rest}
        ref={box}
        id={id}
        value={value}
        role="combobox"
        aria-expanded={visible}
        aria-autocomplete="list"
        aria-controls={visible ? listId : undefined}
        aria-activedescendant={visible && shown[at] ? `${listId}-${at}` : undefined}
        autoComplete="off"
        onChange={(e) => {
          onChange?.(e);
          setAt(-1);
          setOpen(true);
        }}
        onClick={() => {
          setAt(-1);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className={cx(CONTROL, 'h-11 sm:h-10 px-3.5 text-sm', className)}
      />
      <Popup open={visible} anchor={box} popup={popup} onClose={() => setOpen(false)} wanted={260}>
        <div id={listId} role="listbox" className="overflow-y-auto overscroll-contain p-1.5">
          {shown.map((s, i) => (
            <div
              key={s}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={plain(s) === q}
              onPointerMove={() => i !== at && setAt(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
              className={cx(
                'flex items-center min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl text-sm cursor-pointer',
                plain(s) === q ? 'bg-brand-soft text-brand-soft-ink font-medium' : i === at ? 'bg-sunken' : ''
              )}
            >
              {s}
            </div>
          ))}
        </div>
      </Popup>
    </>
  );
}

/* ------------------------------------------------------------------ Date */

const DAY = 86_400_000;
const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const parse = (v: unknown): Date | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(`${v}T00:00:00Z`) : null);
/** Today where the person is, as a plain date. */
const today = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
};
/** Same day in another month, or its last day. */
function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate())));
}
/** 0 = Sunday. The first day of the week where the person lives; Monday when the browser cannot say. */
function weekStart(locale: string | undefined): number {
  try {
    const l = new Intl.Locale(locale ?? navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7;
  } catch {
    return 1;
  }
}

/** A date field. Value and events are "YYYY-MM-DD", like <input type="date">. */
export function DateInput({
  value,
  min,
  max,
  required,
  onChange,
  disabled,
  className,
  id,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'min' | 'max' | 'type'> & { value: string; min?: string; max?: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [isOpen, setOpen] = useState(false);
  const [day, setDay] = useState(today);
  const open = isOpen && !disabled;
  const locale = dateLocale();
  const chosen = parse(value);
  const show = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(locale, { timeZone: 'UTC', ...o });
  const allowed = (iso: string) => (!min || iso >= min) && (!max || iso <= max);
  const iso = isoOf(day);

  const start = useMemo(() => weekStart(locale), [locale]);
  const first = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
  const from = first.getTime() - ((first.getUTCDay() - start + 7) % 7) * DAY;
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => new Date(from + (w * 7 + d) * DAY))).filter((w) => w.some((d) => d.getUTCMonth() === first.getUTCMonth()));

  const close = (back = true) => {
    setOpen(false);
    if (back) trigger.current?.focus({ preventScroll: true });
  };
  const pick = (v: string) => {
    if (v && !allowed(v)) return;
    close();
    if (v !== value) send(onChange, v, id, rest.name);
  };

  // The highlighted day holds the focus, so arrow keys and screen readers follow it.
  const moved = useRef(false);
  useEffect(() => {
    if (!open) return;
    const run = requestAnimationFrame(() => {
      if (moved.current) popup.current?.querySelector<HTMLElement>(`[data-day="${iso}"]`)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(run);
  }, [open, iso]);
  const go = (d: Date, focus = true) => {
    moved.current = focus;
    setDay(d);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      // Tab goes round inside the calendar while it is open.
      e.stopPropagation();
      const items = [...(popup.current?.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])') ?? [])];
      const i = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      return;
    }
    if (!(e.target as HTMLElement).dataset.day) return;
    const by: Record<string, () => Date> = {
      ArrowLeft: () => new Date(day.getTime() - DAY),
      ArrowRight: () => new Date(day.getTime() + DAY),
      ArrowUp: () => new Date(day.getTime() - 7 * DAY),
      ArrowDown: () => new Date(day.getTime() + 7 * DAY),
      PageUp: () => addMonths(day, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(day, e.shiftKey ? 12 : 1),
    };
    if (by[e.key]) {
      e.preventDefault();
      go(by[e.key]());
    }
  };

  const twice = (turn?: string) => <span className={cx('flex -space-x-2.5', turn)}><ChevronRight className="size-4" /><ChevronRight className="size-4" /></span>;
  const nav = 'size-9 inline-flex items-center justify-center rounded-full text-ink-muted hover:bg-sunken hover:text-ink';
  const small = 'h-8 px-3 rounded-full text-[13px] font-medium text-brand hover:bg-sunken disabled:opacity-40 disabled:hover:bg-transparent';
  const now = isoOf(today());
  return (
    <div className={cx('relative min-w-0', className)}>
      <button
        {...(rest as object)}
        ref={trigger}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) return close();
          go(chosen ?? parse(max && now > max ? max : min && now < min ? min : now)!);
          setOpen(true);
        }}
        className={cx(CONTROL, 'h-11 sm:h-10 ps-3.5 pe-10 text-sm text-start cursor-pointer hover:border-ink-faint', open && 'border-brand ring-2 ring-brand/20')}
      >
        <span className={cx('block truncate', !chosen && 'text-ink-muted')}>{chosen ? show(chosen, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Choose a date'}</span>
      </button>
      <Calendar className="size-4 text-ink-faint absolute end-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <Popup open={open} anchor={trigger} popup={popup} onClose={() => close(false)} minWidth={296} maxWidth={312} wanted={376} needed={344}>
        <div role="dialog" aria-label="Choose a date" onKeyDown={onKeyDown} className="w-full max-w-80 mx-auto p-3 overflow-y-auto">
          <div className="flex items-center justify-between gap-1">
            <div className="flex">
              <button type="button" className={nav} aria-label="Previous year" onClick={() => go(addMonths(day, -12), false)}>{twice('rotate-180')}</button>
              <button type="button" className={nav} aria-label="Previous month" onClick={() => go(addMonths(day, -1), false)}>
                <ChevronRight className="size-4 rotate-180" />
              </button>
            </div>
            <div className="text-sm font-medium text-ink" aria-live="polite">{show(day, { month: 'long', year: 'numeric' })}</div>
            <div className="flex">
              <button type="button" className={nav} aria-label="Next month" onClick={() => go(addMonths(day, 1), false)}>
                <ChevronRight className="size-4" />
              </button>
              <button type="button" className={nav} aria-label="Next year" onClick={() => go(addMonths(day, 12), false)}>{twice()}</button>
            </div>
          </div>
          <div role="grid" className="mt-1">
            <div role="row" className="grid grid-cols-7">
              {weeks[0].map((d) => (
                <span key={d.getUTCDay()} role="columnheader" aria-label={show(d, { weekday: 'long' })} className="h-8 flex items-center justify-center text-xs text-ink-faint">
                  {show(d, { weekday: 'narrow' })}
                </span>
              ))}
            </div>
            {weeks.map((w) => (
              <div role="row" key={isoOf(w[0])} className="grid grid-cols-7">
                {w.map((d) => {
                  const v = isoOf(d);
                  const on = v === value;
                  return (
                    <span role="gridcell" aria-selected={on} key={v} className="flex justify-center">
                      <button
                        type="button"
                        data-day={v}
                        tabIndex={v === iso ? 0 : -1}
                        aria-disabled={!allowed(v) || undefined}
                        aria-current={v === now ? 'date' : undefined}
                        aria-label={show(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                        onClick={() => pick(v)}
                        className={cx(
                          'size-9 rounded-full text-[13px] tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-brand',
                          on ? 'bg-brand text-brand-ink font-semibold' : !allowed(v) ? 'opacity-30 cursor-not-allowed' : cx('hover:bg-sunken', d.getUTCMonth() === day.getUTCMonth() ? 'text-ink' : 'text-ink-faint'),
                          v === now && !on && 'border border-brand'
                        )}
                      >
                        {show(d, { day: 'numeric' })}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between">
            <button type="button" className={small} disabled={!!required || !value} onClick={() => pick('')}>Clear</button>
            <button type="button" className={small} disabled={!allowed(now)} onClick={() => pick(now)}>Today</button>
          </div>
        </div>
      </Popup>
    </div>
  );
}
