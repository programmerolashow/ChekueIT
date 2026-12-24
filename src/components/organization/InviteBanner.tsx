/** Shown on every page while someone has an unanswered team invite. */
import { useEffect, useState } from 'react';
import { orgApi, orgError, type MyInvite } from '../../lib/orgApi';
import { Users } from '../ui/icons';
import { Button } from '../ui/primitives';
import { ROLE_TEXT } from './shared';

export function InviteBanner({ uid, onJoined }: { uid: string; onJoined: () => Promise<void> }) {
  const [invites, setInvites] = useState<MyInvite[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    orgApi.invites().then((i) => live && setInvites(i)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [uid]);
  const answer = async (i: MyInvite, a: 'accept' | 'decline') => {
    setBusy(i.id + a);
    setError(null);
    try {
      await orgApi.answerInvite(i.id, a);
      if (a === 'accept') await onJoined();
      setInvites((all) => all.filter((x) => x.id !== i.id));
    } catch (e) {
      setError(orgError(e));
    } finally {
      setBusy(null);
    }
  };
  if (!invites.length) return null;
  return (
    <div className="mx-4 lg:mx-8 mt-4 space-y-2 print:hidden">
      {invites.map((i) => (
        <section key={i.id} aria-label="Team invite" className="px-4 py-3 bg-surface border border-line rounded-2xl flex flex-wrap items-center gap-3">
          <Users className="size-5 text-brand shrink-0" />
          <p className="text-sm text-ink min-w-0 flex-1 basis-60 wrap-anywhere">
            {i.invitedBy ?? 'Someone'} invited you to join <strong>{i.organizationName}</strong>{i.organizationVerified ? '' : ' (not yet verified by ChekueIT)'} as {ROLE_TEXT[i.role].toLowerCase()}. The owner sees how many of the team's checks you use, not what you check.
          </p>
          <span className="flex gap-2">
            <Button size="sm" disabled={busy !== null} loading={busy === `${i.id}decline`} onClick={() => void answer(i, 'decline')}>Decline</Button>
            <Button size="sm" variant="primary" disabled={busy !== null} loading={busy === `${i.id}accept`} onClick={() => void answer(i, 'accept')}>Accept</Button>
          </span>
        </section>
      ))}
      {error && <p role="alert" className="text-[13px] text-risk-critical-ink px-4">{error}</p>}
    </div>
  );
}
