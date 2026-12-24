import { useState } from 'react';
import { ACCOUNT_TYPES } from '../../shared/onboarding';
import { Plug, UserCheck } from '../ui/icons';
import { Button, Card, CardHeader, Notice } from '../ui/primitives';
import { OrgApplicationCard } from '../organization/OrgApplicationCard';
import { setDeveloperTools, type UserProfileDoc } from '../../lib/storageService';

/**
 * Shows the account type (set during onboarding) with a way to change it, and
 * the developer tools switch, so a personal account can add API access later
 * without losing anything. The server decides what each choice unlocks.
 */
export function ExperienceCard({
  profile,
  onProfileUpdated,
  onChangeAccountType,
}: {
  profile: UserProfileDoc;
  onProfileUpdated: (next: UserProfileDoc) => void;
  onChangeAccountType: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isAdmin = profile.role === 'admin';
  const devOn = profile.developerEnabled === true;
  const typeLabel = ACCOUNT_TYPES.find((t) => t.value === profile.accountType)?.label;

  const toggleDev = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      onProfileUpdated(await setDeveloperTools(!devOn));
      setNotice(devOn ? 'Developer tools are off. Your API keys stop working until you turn them back on.' : 'Developer tools are on. Find them under "Developers" in the menu.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change developer tools.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title="How you use ChekueIT" description="This decides what appears in your menu. Changing it keeps your history." />

      <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div className="flex items-center gap-2 text-sm text-ink min-w-0">
          <UserCheck weight="bold" className="size-4 text-brand shrink-0" />
          <span className="truncate">
            {isAdmin ? 'Administrator: every tool is turned on.' : typeLabel ?? 'Not set yet'}
          </span>
        </div>
        {!isAdmin && (
          <Button size="sm" onClick={onChangeAccountType}>
            Change account type
          </Button>
        )}
      </div>

      {!isAdmin && (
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
          <Button variant={devOn ? 'secondary' : 'primary'} size="sm" loading={busy} disabled={busy} onClick={toggleDev} role="switch" aria-checked={devOn}>
            {devOn ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
      )}

      {!isAdmin && profile.role !== 'business' && (
        <div className="mt-5 pt-5 border-t border-line">
          <OrgApplicationCard />
        </div>
      )}

      {notice && <Notice tone="low" className="mt-4">{notice}</Notice>}
      {error && <Notice tone="critical" className="mt-4">{error}</Notice>}
    </Card>
  );
}
