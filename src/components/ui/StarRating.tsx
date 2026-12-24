import { useId, useState } from 'react';
import { STAR_LABELS } from '../../shared/experienceFeedback';
import { Star } from './icons';
import { cx } from './primitives';

/** Five stars as a radio group: arrow keys, touch and screen readers work natively. Nothing is chosen until the person chooses. */
export function StarRating({ label, value, onChange, size = 'md', invalid }: { label: string; value: number | null; onChange: (v: number) => void; size?: 'md' | 'lg'; invalid?: boolean }) {
  const name = useId();
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <div role="radiogroup" aria-label={label} aria-invalid={invalid || undefined} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex -ml-1.5" onMouseLeave={() => setHover(null)}>
        {STAR_LABELS.map((text, i) => {
          const n = i + 1;
          return (
            <label key={n} onMouseEnter={() => setHover(n)} title={text} className={cx('relative flex items-center justify-center rounded-full cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-brand', size === 'lg' ? 'size-12' : 'size-11 sm:size-9')}>
              <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} aria-label={`${n} of 5, ${text}`} className="absolute inset-0 opacity-0 cursor-pointer" />
              <Star weight={n <= shown ? 'bold' : 'outline'} className={cx(size === 'lg' ? 'size-8' : 'size-6', n <= shown ? 'text-brand' : 'text-ink-faint')} />
            </label>
          );
        })}
      </div>
      <span className="text-[13px] text-ink-muted" aria-hidden="true">{shown ? STAR_LABELS[shown - 1] : 'Not rated'}</span>
    </div>
  );
}

/** A rating that was already given. */
export function Stars({ value }: { value: number }) {
  return (
    <span role="img" aria-label={`${value} of 5 stars, ${STAR_LABELS[value - 1]}`} className="inline-flex">
      {STAR_LABELS.map((_, i) => <Star key={i} weight={i < value ? 'bold' : 'outline'} className={cx('size-4', i < value ? 'text-brand' : 'text-ink-faint')} />)}
    </span>
  );
}
