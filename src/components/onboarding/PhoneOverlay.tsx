import { useEffect, useRef, useState, type FormEvent } from 'react';
import { savePhone, type UserProfileDoc } from '../../lib/storageService';
import { Button, Field, Input } from '../ui/primitives';
import { LogoMark } from '../shell/Shell';

/**
 * Asks for a phone number after a Google sign-in when there is none on file
 * (and Google didn't provide one). Can't be closed, but the person can always
 * sign out. New accounts give the number in OnboardingOverlay instead.
 */
export function PhoneOverlay({ email, country, onDone, onSignOut }: { email: string; country?: string | null; onDone: (next: UserProfileDoc) => void; onSignOut: () => void }) {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!phone.trim()) {
      setError('Phone number is required.');
      inputRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onDone(await savePhone(phone));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your number. Try again.');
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
        aria-labelledby="phone-title"
        className="w-full sm:max-w-md max-h-dvh overflow-y-auto bg-canvas rounded-t-3xl sm:rounded-3xl border border-line px-5 sm:px-8 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-3">
          <LogoMark />
          <Button type="button" size="sm" variant="ghost" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
        <h2 id="phone-title" className="text-xl font-semibold text-ink mt-5">Add your phone number</h2>
        <p className="text-sm text-ink-muted mt-1 wrap-anywhere">We'll save it with your Google account, {email}.</p>
        <div className="mt-5">
          <Field label="Phone number" htmlFor="phone-number" hint="Use the local format for your country, or start with the country code, e.g. +44." error={error ?? undefined}>
            <Input
              ref={inputRef}
              id="phone-number"
              type="tel"
              autoComplete="tel"
              placeholder={country && country !== 'NG' ? '+44 20 7946 0000' : '0803 000 0000'}
              value={phone}
              aria-invalid={error ? true : undefined}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
        </div>
        <Button type="submit" variant="primary" className="w-full mt-6" disabled={saving}>
          {saving ? 'Saving…' : 'Continue'}
        </Button>
      </form>
    </div>
  );
}
