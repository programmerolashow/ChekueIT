/** Form pieces shared by account setup and the organisation application. */
import { useMemo, type ReactNode } from 'react';
import { currentLanguage } from '../../i18n';
import { languageOf } from '../../shared/languages';
import { COUNTRY_CODES, deviceZone } from '../../shared/regions';
import { NIGERIAN_STATES, type Option } from '../../shared/onboarding';
import { cx, Field, Input, Select } from '../ui/primitives';

export type Errors = Record<string, string>;

/** Every country, named in the language on screen (English where the browser has no name). */
export function useCountries(): Option[] {
  const language = currentLanguage();
  return useMemo(() => {
    const names = new Intl.DisplayNames([languageOf(language).locale, 'en'], { type: 'region' });
    return COUNTRY_CODES.map((value) => ({ value, label: names.of(value) ?? value })).sort((x, y) => x.label.localeCompare(y.label, language));
  }, [language]);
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

/** Browsers still list these zones under their former city names. */
const CURRENT_NAME: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
};

/** Every time zone, or "same as this device" (an empty value). */
export function ZoneChoice({ id, value, disabled, onChange }: { id: string; value: string; disabled?: boolean; onChange: (v: string) => void }) {
  const zones = useMemo(() => {
    const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    // A saved zone the browser lists under another name still has to show.
    return [...new Set([...all.map((z) => CURRENT_NAME[z] ?? z), 'UTC', ...(value ? [value] : [])])].sort();
  }, [value]);
  return (
    <Field label="Time zone" htmlFor={id}>
      <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{`Same as this device (${deviceZone()})`}</option>
        {zones.map((z) => (
          <option key={z} value={z} translate="no">{z.replace(/_/g, ' ')}</option>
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
