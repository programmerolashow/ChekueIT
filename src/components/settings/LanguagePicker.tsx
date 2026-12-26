import { useEffect, useState } from 'react';
import { currentLanguage, preview, showLanguage } from '../../i18n';
import { LANGUAGES, languageOf } from '../../shared/languages';
import { saveLanguage } from '../../lib/storageService';
import { AlertCircle, CheckCircle2, X } from '../ui/icons';
import { Button, Card, CardHeader, cx, IconButton, Notice, Select } from '../ui/primitives';

/** Language names always stay in their own language, so they carry translate="no". */
export function LanguageGrid({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (code: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Language" className="grid grid-cols-2 sm:grid-cols-3 gap-2">
      {LANGUAGES.map((l) => (
        <button
          key={l.code}
          type="button"
          role="radio"
          aria-checked={l.code === value}
          lang={l.code}
          disabled={disabled}
          translate="no"
          onClick={() => onChange(l.code)}
          className={cx(
            'min-h-11 rounded-full border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60',
            l.code === value ? 'border-brand bg-brand-soft text-brand-soft-ink' : 'border-line bg-surface text-ink hover:border-line-strong'
          )}
        >
          {l.native}
        </button>
      ))}
    </div>
  );
}

const SAMPLES = ['Verify before you trust', 'High Risk', 'Do not enter your password or card details.'];

/** A few lines in the chosen language before it is applied. */
export function LanguagePreview({ code }: { code: string }) {
  const [lines, setLines] = useState<string[]>(SAMPLES);
  useEffect(() => {
    let on = true;
    void Promise.all(SAMPLES.map((s) => preview(code, s))).then((l) => on && setLines(l));
    return () => {
      on = false;
    };
  }, [code]);
  return (
    <div lang={code} dir={languageOf(code).dir} className="rounded-2xl border border-line bg-surface p-4 space-y-1.5">
      <p translate="no" className="text-[15px] font-semibold text-ink">{lines[0]}</p>
      <p translate="no" className="text-sm font-medium text-risk-high-ink">{lines[1]}</p>
      <p translate="no" className="text-sm text-ink-muted">{lines[2]}</p>
    </div>
  );
}

/** Saves on the account first, then shows it. On failure nothing changes. */
async function change(code: string, signedIn: boolean): Promise<void> {
  const before = currentLanguage();
  await showLanguage(code);
  if (!signedIn) return;
  try {
    await saveLanguage(code);
  } catch (e) {
    await showLanguage(before);
    throw e;
  }
}

export function LanguageCard({ onSaved }: { onSaved: (code: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<'saved' | 'failed' | null>(null);
  const pick = async (code: string) => {
    if (code === currentLanguage()) return;
    setBusy(true);
    setState(null);
    try {
      await change(code, true);
      onSaved(code);
      setState('saved');
    } catch {
      setState('failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-4">
      <CardHeader title="Language" description="Used for the app, check results, Sentry, notifications and emails. It follows your account to every device." />
      <LanguageGrid value={currentLanguage()} disabled={busy} onChange={(c) => void pick(c)} />
      <div aria-live="polite">
        {state === 'saved' && <Notice tone="low" icon={CheckCircle2}>Your language has been updated.</Notice>}
        {state === 'failed' && <Notice tone="critical" icon={AlertCircle}>Your language could not be changed. Check your connection and try again.</Notice>}
      </div>
      <p className="text-[13px] text-ink-muted">
        New translations are still being checked by native speakers. Some pages, legal documents and the API reference are in English.
      </p>
    </Card>
  );
}

/** Shown once to accounts that existed before languages did. Closing it keeps English. */
export function LanguagePrompt({ onDone }: { onDone: (code: string) => void }) {
  const [code, setCode] = useState(currentLanguage());
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (next: string) => {
    setBusy(true);
    setFailed(false);
    try {
      await change(next, true);
      onDone(next);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-4">
      <CardHeader
        title="ChekueIT now speaks more languages"
        description="Choose the one you want to read. You can change it anytime in Settings."
        action={<IconButton icon={X} label="Keep the current language" onClick={() => void save(currentLanguage())} />}
      />
      <LanguageGrid value={code} disabled={busy} onChange={setCode} />
      {failed && <Notice tone="critical" icon={AlertCircle}>Your language could not be changed. Check your connection and try again.</Notice>}
      <Button variant="primary" disabled={busy} onClick={() => void save(code)}>Use this language</Button>
    </Card>
  );
}

/** Small menu for signed-out pages. Kept on this device until the person signs in. */
export function LanguageMenu({ className }: { className?: string }) {
  return (
    <Select aria-label="Language" translate="no" value={currentLanguage()} onChange={(e) => void showLanguage(e.target.value).catch(() => undefined)} className={cx('w-auto max-w-32 rounded-full', className)}>
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code} lang={l.code} translate="no">
          {l.native}
        </option>
      ))}
    </Select>
  );
}
