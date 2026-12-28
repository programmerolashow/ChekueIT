import { useEffect, useState, type FormEvent } from 'react';
import { saveRegion } from '../../lib/storageService';
import { deviceZone, suggestCountry } from '../../shared/regions';
import { LogoMark } from '../shell/Shell';
import { Button } from '../ui/primitives';
import { Choice, useCountries, ZoneChoice, type Errors } from './fields';

/**
 * Asks people who signed up earlier for their country and time zone. Can't be
 * closed, but the person can always sign out. New accounts answer the same
 * questions in OnboardingOverlay. The country is only suggested, never assumed.
 */
export function RegionOverlay({
  country: saved,
  timezone,
  onDone,
  onSignOut,
}: {
  country?: string | null;
  timezone?: string | null;
  onDone: (next: { country: string | null; timezone: string | null }) => void;
  onSignOut: () => void;
}) {
  const countries = useCountries();
  const [country, setCountry] = useState(saved ?? suggestCountry(deviceZone()));
  const [zone, setZone] = useState(timezone ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.getElementById('ob-country')?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!country) {
      setErrors({ country: 'Choose a country.' });
      document.getElementById('ob-country')?.focus();
      return;
    }
    setSaving(true);
    setFailed(false);
    try {
      onDone(await saveRegion({ country, timezone: zone || null }));
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-6" role="presentation">
      <form
        onSubmit={submit}
        noValidate
        role="dialog"
        aria-modal="true"
        aria-labelledby="region-title"
        className="w-full sm:max-w-md max-h-dvh overflow-y-auto bg-canvas rounded-t-3xl sm:rounded-3xl border border-line px-5 sm:px-8 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-3">
          <LogoMark />
          <Button type="button" size="sm" variant="ghost" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
        <h2 id="region-title" className="text-xl font-semibold text-ink mt-5">Where are you based?</h2>
        <p className="text-sm text-ink-muted mt-1">We use this for dates, times, phone numbers and safety advice that fits your country. You can change it anytime in Settings.</p>
        <div className="mt-5 space-y-4">
          <Choice
            id="country"
            label="Country"
            value={country}
            options={countries}
            onChange={(v) => {
              setCountry(v);
              setErrors({});
            }}
            errors={errors}
          />
          <ZoneChoice id="ob-timezone" value={zone} onChange={setZone} />
        </div>
        {failed && <p role="alert" className="text-xs text-risk-critical-ink mt-3">Your change could not be saved. Check your connection and try again.</p>}
        <Button type="submit" variant="primary" className="w-full mt-6" disabled={saving}>
          {saving ? 'Saving…' : 'Continue'}
        </Button>
      </form>
    </div>
  );
}
