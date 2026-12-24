/** Form pieces shared by account setup and the organisation application. */
import { useMemo, type ReactNode } from 'react';
import { NIGERIAN_STATES, type Option } from '../../shared/onboarding';
import { cx, Field, Input, Select } from '../ui/primitives';

export type Errors = Record<string, string>;

/** Countries from the browser's own region names (ISO 3166-1 alpha-2), Nigeria first. */
export function useCountries(): Option[] {
  return useMemo(() => {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    const skip = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);
    const out: Option[] = [];
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        if (skip.has(code)) continue;
        let name: string | undefined;
        try {
          name = names.of(code);
        } catch {
          name = undefined;
        }
        if (name && name !== code) out.push({ value: code, label: name });
      }
    }
    out.sort((x, y) => x.label.localeCompare(y.label));
    const ng = out.findIndex((o) => o.value === 'NG');
    if (ng > 0) out.unshift(...out.splice(ng, 1));
    return out;
  }, []);
}

export function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <fieldset className="mt-6 space-y-4">
      <legend className="text-[15px] font-semibold text-ink">{title}</legend>
      {description && <p className="text-[13px] text-ink-muted -mt-2">{description}</p>}
      {children}
    </fieldset>
  );
}

export function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{children}</div>;
}

export function Text({
  id,
  label,
  value,
  onChange,
  errors,
  optional,
  hint,
  type = 'text',
  placeholder,
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  errors: Errors;
  optional?: boolean;
  hint?: string;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
}) {
  return (
    <Field label={label} htmlFor={`ob-${id}`} optional={optional} hint={hint} error={errors[id]}>
      <Input
        id={`ob-${id}`}
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-invalid={errors[id] ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

export function Choice({
  id,
  label,
  value,
  options,
  onChange,
  errors,
  optional,
}: {
  id: string;
  label: string;
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  errors: Errors;
  optional?: boolean;
}) {
  return (
    <Field label={label} htmlFor={`ob-${id}`} optional={optional} error={errors[id]}>
      <Select id={`ob-${id}`} value={value} aria-invalid={errors[id] ? true : undefined} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function Region(props: { id: string; country: string; value: string; onChange: (v: string) => void; errors: Errors; optional?: boolean }) {
  if (props.country === 'NG') {
    return <Choice {...props} label="State" optional={false} options={NIGERIAN_STATES.map((s) => ({ value: s, label: s }))} />;
  }
  return <Text {...props} label="State / region" optional={props.optional} autoComplete="address-level1" />;
}

export function Chips({ id, label, options, value, onChange, errors }: { id: string; label: string; options: Option[]; value: string[]; onChange: (v: string[]) => void; errors: Errors }) {
  return (
    <Field label={label} hint="Choose all that apply." error={errors[id]}>
      <div id={`ob-${id}`} tabIndex={-1} role="group" aria-label={label} className="flex flex-wrap gap-2 outline-none">
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
              className={cx(
                'h-9 px-3.5 rounded-full border text-[13px] transition-colors',
                on ? 'bg-brand text-brand-ink border-brand' : 'bg-surface text-ink border-line-strong hover:border-ink-faint'
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </Field>
  );
}
