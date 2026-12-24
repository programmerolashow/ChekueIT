/**
 * ChekueIT UI primitives. Mobile-first: every control has a >= 44px touch target
 * on small screens and tightens at `sm:`. Design rules: rounded-full buttons,
 * no box shadows (depth comes from borders and surface tone), semantic tokens.
 */
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Loader2, X, type IconComponent } from './icons';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ Button */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-brand-ink hover:bg-brand-hover border border-transparent',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken',
  subtle: 'bg-sunken text-ink border border-transparent hover:bg-line',
  ghost: 'bg-transparent text-ink-muted border border-transparent hover:bg-sunken hover:text-ink',
  danger: 'bg-risk-critical text-white border border-transparent hover:opacity-90',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-9 sm:h-8 px-3.5 text-[13px] gap-1.5',
  md: 'h-11 sm:h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-[15px] gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconComponent;
  iconRight?: IconComponent;
  loading?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, iconRight: IconRight, loading, block, className, children, disabled, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center rounded-full font-medium whitespace-nowrap select-none transition-colors',
        'disabled:opacity-50 disabled:pointer-events-none',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        block && 'w-full',
        className
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 shrink-0" /> : Icon ? <Icon className="size-4.5 shrink-0" /> : null}
      {children}
      {IconRight && !loading && <IconRight className="size-4 shrink-0" />}
    </button>
  );
});

export function IconButton({
  icon: Icon,
  label,
  active,
  className,
  size = 'md',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconComponent; label: string; active?: boolean; size?: 'sm' | 'md' }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex items-center justify-center rounded-full text-ink-muted hover:text-ink hover:bg-sunken transition-colors shrink-0',
        size === 'md' ? 'size-11 sm:size-10' : 'size-9 sm:size-8',
        active && 'text-ink bg-sunken',
        className
      )}
      {...rest}
    >
      <Icon weight={active ? 'bold' : 'outline'} className={size === 'md' ? 'size-5' : 'size-4.5'} />
    </button>
  );
}

/* -------------------------------------------------------------- Surfaces */

export function Card({
  children,
  className,
  padded = true,
  as: Tag = 'section',
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
  as?: 'section' | 'div' | 'article';
}) {
  return (
    <Tag className={cx('bg-surface border border-line rounded-2xl min-w-0', padded && 'p-4 sm:p-5', className)}>{children}</Tag>
  );
}

export function CardHeader({
  title,
  description,
  action,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold text-ink leading-6">{title}</h3>
        {description && <p className="text-[13px] text-ink-muted mt-0.5 leading-5">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="text-xs font-medium text-ink-faint mb-1.5">{eyebrow}</div>}
        <h1 className="text-[22px] sm:text-2xl font-semibold text-ink leading-tight">{title}</h1>
        {description && <p className="text-sm text-ink-muted mt-1.5 max-w-2xl leading-6">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </header>
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cx('border-0 border-t border-line', className)} />;
}

/* ----------------------------------------------------------------- Badge */

export type Tone = 'neutral' | 'brand' | 'low' | 'moderate' | 'elevated' | 'high' | 'critical';

const TONES: Record<Tone, string> = {
  neutral: 'bg-sunken text-ink-muted',
  brand: 'bg-brand-soft text-brand-soft-ink',
  low: 'bg-risk-low-soft text-risk-low-ink',
  moderate: 'bg-risk-moderate-soft text-risk-moderate-ink',
  elevated: 'bg-risk-elevated-soft text-risk-elevated-ink',
  high: 'bg-risk-high-soft text-risk-high-ink',
  critical: 'bg-risk-critical-soft text-risk-critical-ink',
};

export function Badge({
  tone = 'neutral',
  icon: Icon,
  children,
  className,
}: {
  tone?: Tone;
  icon?: IconComponent;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0',
        TONES[tone],
        className
      )}
    >
      {Icon && <Icon weight="bold" className="size-3.5 shrink-0" />}
      {children}
    </span>
  );
}

export function riskTone(score: number): Tone {
  if (score >= 80) return 'critical';
  if (score >= 60) return 'high';
  if (score >= 40) return 'elevated';
  if (score >= 20) return 'moderate';
  return 'low';
}

/* ----------------------------------------------------------------- Forms */

const CONTROL =
  'w-full bg-surface border border-line-strong rounded-xl text-ink placeholder:text-ink-faint ' +
  'focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors disabled:opacity-60';

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  optional,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  optional?: boolean;
}) {
  return (
    <div className="space-y-1.5 min-w-0">
      <label htmlFor={htmlFor} className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
        {label}
        {optional && <span className="text-ink-faint font-normal">Optional</span>}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-risk-critical-ink">{error}</p>
      ) : hint ? (
        <p className="text-xs text-ink-faint leading-5">{hint}</p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { leadingIcon?: IconComponent }>(
  function Input({ className, leadingIcon: Lead, ...rest }, ref) {
    if (Lead) {
      return (
        <div className="relative">
          <Lead className="size-4.5 text-ink-faint absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input ref={ref} className={cx(CONTROL, 'h-11 sm:h-10 pl-10 pr-3.5 text-sm', className)} {...rest} />
        </div>
      );
    }
    return <input ref={ref} className={cx(CONTROL, 'h-11 sm:h-10 px-3.5 text-sm', className)} {...rest} />;
  }
);

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative min-w-0">
      <select className={cx(CONTROL, 'h-11 sm:h-10 pl-3.5 pr-9 text-sm appearance-none cursor-pointer', className)} {...rest}>
        {children}
      </select>
      <ChevronDown className="size-4 text-ink-faint absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
    </div>
  );
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(CONTROL, 'px-3.5 py-2.5 text-sm leading-6 resize-y', className)} {...rest} />;
}

/** Horizontal, scrollable on narrow screens; equal-width when `fill`. */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  fill,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string; icon?: IconComponent }>;
  fill?: boolean;
  label: string;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  // On narrow screens the bar scrolls: keep the selected option in view.
  useEffect(() => {
    const bar = barRef.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (bar && tab && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
  }, [value]);
  return (
    <div ref={barRef} role="tablist" aria-label={label} className={cx('relative flex p-1 bg-sunken rounded-full overflow-x-auto scrollbar-none', fill ? 'w-full' : 'w-full sm:w-auto')}>
      {options.map((opt) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cx(
              'inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-colors',
              fill && 'flex-1',
              active ? 'bg-surface text-ink' : 'text-ink-muted hover:text-ink'
            )}
          >
            {Icon && <Icon weight={active ? 'bold' : 'outline'} className="size-4 shrink-0" />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------- Empty state */

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: IconComponent;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-col items-center text-center px-6 py-10 sm:py-12', className)}>
      <div className="size-12 rounded-full bg-sunken flex items-center justify-center mb-4">
        <Icon className="size-6 text-ink-faint" />
      </div>
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {description && <p className="text-[13px] text-ink-muted mt-1 max-w-sm leading-5">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/* --------------------------------------------------------------- Sheet */

/**
 * Bottom sheet on mobile, centred dialog from `sm:` up. Traps focus, closes on
 * Escape / backdrop, restores focus to the opener and locks page scroll.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Read through a ref: an inline onClose changes on every keystroke, and
  // re-running the effect below would move focus out of the field being typed in.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    const focusables = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
        ) ?? []
      );
    (focusables()[0] ?? panel)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const width = size === 'sm' ? 'sm:max-w-md' : size === 'lg' ? 'sm:max-w-2xl' : 'sm:max-w-lg';

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center print:hidden">
      <div className="absolute inset-0 bg-black/45" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          'relative w-full bg-surface border border-line flex flex-col max-h-[88dvh]',
          'rounded-t-3xl sm:rounded-2xl sm:m-4',
          width
        )}
      >
        <div className="sm:hidden flex justify-center pt-2.5" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-line-strong" />
        </div>
        <div className="flex items-start justify-between gap-3 px-5 pt-3 sm:pt-5 pb-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[17px] font-semibold text-ink">
              {title}
            </h2>
            {description && <p className="text-[13px] text-ink-muted mt-0.5">{description}</p>}
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} size="sm" className="-mr-1.5" />
        </div>
        <div className="px-5 pb-5 overflow-y-auto overscroll-contain">{children}</div>
        {footer && <div className="px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-line flex flex-col-reverse sm:flex-row sm:justify-end gap-2">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

/** Confirmation for destructive actions (delete, revoke). */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  tone = 'danger',
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} block className="sm:w-auto">
            Cancel
          </Button>
          <Button variant={tone} onClick={onConfirm} loading={busy} block className="sm:w-auto">
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description && <p className="text-sm text-ink-muted leading-6">{description}</p>}
    </Sheet>
  );
}

/* ------------------------------------------------------------- Skeleton */

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-lg bg-sunken', className)} aria-hidden="true" />;
}

/* --------------------------------------------------------------- Notice */

const NOTICE_TONES = {
  critical: 'bg-risk-critical-soft text-risk-critical-ink',
  elevated: 'bg-risk-elevated-soft text-risk-elevated-ink',
  low: 'bg-risk-low-soft text-risk-low-ink',
  neutral: 'bg-sunken text-ink-muted',
} as const;

/** Inline callout. Errors and warnings are announced; success/neutral are polite. */
export function Notice({
  tone,
  icon: Icon,
  children,
  className,
  action,
}: {
  tone: keyof typeof NOTICE_TONES;
  icon?: IconComponent;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  return (
    <div
      role={tone === 'critical' || tone === 'elevated' ? 'alert' : 'status'}
      className={cx('flex items-start gap-2.5 px-4 py-3 rounded-2xl text-[13px] leading-5', NOTICE_TONES[tone], className)}
    >
      {Icon && <Icon weight="bold" className="size-4 shrink-0 mt-0.5" />}
      <div className="min-w-0 flex-1 wrap-break-word">{children}</div>
      {action && <div className="shrink-0 -my-1">{action}</div>}
    </div>
  );
}
