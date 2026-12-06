import { useState } from 'react';
import { Building2, Plug, UserCheck } from '../ui/icons';
import { Button, Card, CardHeader, Notice } from '../ui/primitives';
import { refreshProfile, setDeveloperTools, updateUserProfileSettings, type UserProfileDoc } from '../../lib/storageService';

/**
 * Lets a signed-in user choose how ChekueIT looks for them: personal or
 * business, and whether developer tools are on. The server decides what each
 * choice unlocks; nothing here grants access by itself.
 */
export function ExperienceCard({
  profile,
  onProfileUpdated,
}: {
  profile: UserProfileDoc;
  onProfileUpdated: (next: UserProfileDoc) => void;
}) {
  const [busy, setBusy] = useState<'type' | 'dev' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isAdmin = profile.role === 'admin';
  const accountType: 'user' | 'business' = profile.role === 'business' ? 'business' : 'user';
  const devOn = profile.developerEnabled === true;

  const changeType = async (next: 'user' | 'business') => {
    if (next === accountType || busy) return;
    setBusy('type');
    setError(null);
    setNotice(null);
    try {
      await updateUserProfileSettings(profile.uid, { role: next }, profile.email);
      onProfileUpdated(await refreshProfile());
      setNotice(next === 'business' ? 'Business tools are now in your menu.' : 'Switched to a personal account.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the account type.');
    } finally {
      setBusy(null);
    }
  };

  const toggleDev = async () => {
    if (busy) return;
    setBusy('dev');
    setError(null);
    setNotice(null);
    try {
      onProfileUpdated(await setDeveloperTools(!devOn));
      setNotice(devOn ? 'Developer tools are off. Your API keys stop working until you turn them back on.' : 'Developer tools are on. Find them under "Developers" in the menu.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change developer tools.');
    } finally {
      setBusy(null);
    }
  };

  const option = (value: 'user' | 'business', title: string, text: string, Icon: typeof UserCheck) => {
    const active = accountType === value;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={active}
        disabled={busy !== null || isAdmin}
        onClick={() => changeType(value)}
        className={`flex-1 text-left rounded-2xl border p-4 transition-colors disabled:opacity-60 ${
          active ? 'border-brand bg-brand-soft/40' : 'border-line hover:border-line-strong'
        }`}
      >
        <span className="flex items-center gap-2 text-sm font-medium text-ink">
          <Icon weight={active ? 'bold' : 'outline'} className="size-4 text-brand" />
          {title}
        </span>
        <span className="block text-[13px] text-ink-muted mt-1 leading-5">{text}</span>
      </button>
    );
  };

  return (
    <Card>
      <CardHeader title="How you use ChekueIT" description="Choose what appears in your menu. You can change this at any time and keep your history." />

      <div role="radiogroup" aria-label="Account type" className="mt-4 flex flex-col sm:flex-row gap-3">
        {option('user', 'Personal', 'Check documents, QR codes and links before you trust them.', UserCheck)}
        {option('business', 'Business or organisation', 'Manage checks for a team and register the documents your organisation issues.', Building2)}
      </div>
      {isAdmin && <p className="text-[13px] text-ink-muted mt-2">Administrator accounts have every tool turned on.</p>}

      <div className="mt-5 pt-5 border-t border-line flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium text-ink">
            <Plug weight={devOn ? 'bold' : 'outline'} className="size-4 text-brand" />
            Developer tools
          </div>
          <p className="text-[13px] text-ink-muted mt-1 leading-5">
            For connecting ChekueIT to your own app or website with API keys. Most people don't need this.
          </p>
        </div>
        <Button
          variant={devOn ? 'secondary' : 'primary'}
          size="sm"
          loading={busy === 'dev'}
          disabled={busy !== null}
          onClick={toggleDev}
          role="switch"
          aria-checked={devOn}
        >
          {devOn ? 'Turn off' : 'Turn on'}
        </Button>
      </div>

      {notice && <Notice tone="low" className="mt-4">{notice}</Notice>}
      {error && <Notice tone="critical" className="mt-4">{error}</Notice>}
    </Card>
  );
}
