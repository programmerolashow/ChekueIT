import { useState } from 'react';
import { deleteMyAccount, downloadMyData, type UserProfileDoc } from '../../lib/storageService';
import { signOutUser } from '../../lib/auth';
import { Download, Trash2 } from '../ui/icons';
import { Button, Card, CardHeader, Field, Input, Notice, Sheet } from '../ui/primitives';

/** Download everything, or delete the account. Both act only on the signed-in person. */
export function YourDataCard({ profile }: { profile: UserProfileDoc }) {
  const [busy, setBusy] = useState<'download' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const matches = typed.trim().toLowerCase() === profile.email.toLowerCase();

  const run = async (what: 'download' | 'delete', job: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };
  const remove = () =>
    run('delete', async () => {
      await deleteMyAccount(typed.trim());
      await signOutUser().catch(() => undefined); // the session is already gone on the server
      window.location.replace('/');
    });

  return (
    <Card className="space-y-4">
      <CardHeader title="Your data" description="Download a copy of everything ChekueIT holds about you, or delete your account." />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" icon={Download} loading={busy === 'download'} onClick={() => void run('download', downloadMyData)}>
          Download my data
        </Button>
        <Button variant="danger" icon={Trash2} disabled={busy !== null} onClick={() => { setTyped(''); setError(null); setAsking(true); }}>
          Delete my account
        </Button>
      </div>
      {error && !asking && <Notice tone="critical">{error}</Notice>}
      <Sheet
        open={asking}
        onClose={() => busy === null && setAsking(false)}
        title="Delete your account?"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAsking(false)} disabled={busy !== null} block className="sm:w-auto">Cancel</Button>
            <Button variant="danger" onClick={() => void remove()} disabled={!matches} loading={busy === 'delete'} block className="sm:w-auto">Delete for good</Button>
          </>
        }
      >
        <div className="space-y-4 text-sm text-ink-muted leading-6">
          <p>This happens at once and cannot be undone. Download your data first if you want a copy.</p>
          <ul className="list-disc ps-5 space-y-1">
            <li>Your profile, saved reports, Sentry chats, files and API keys are deleted. Links you shared stop working.</li>
            <li>A paid plan ends now, and the time left is not refunded.</li>
            <li>We keep payments and invoices, because tax law requires it, and checks you made for an organisation, because they belong to it.</li>
            <li>Scam reports you sent keep the reported address or number, but not your words, screenshots or name.</li>
          </ul>
          <Field label="Type your email address to confirm" htmlFor="delete-email" hint={<span translate="no">{profile.email}</span>}>
            <Input id="delete-email" type="email" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
          {error && <Notice tone="critical">{error}</Notice>}
        </div>
      </Sheet>
    </Card>
  );
}
