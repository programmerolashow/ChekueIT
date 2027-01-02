/** Connects a GitHub or GitLab account. What is shown, and what it unlocks, comes from the server. */
import { useState } from 'react';
import { developerIdentity, type DevIdentity, type IdentityProvider, type IdentityStatus } from '../../lib/developerApi';
import { day } from '../organization/shared';
import { AlertTriangle, ArrowRight, ArrowUpRight, CheckCircle2, GitHubMark, GitLabMark } from '../ui/icons';
import { Badge, Button, Card, CardHeader, ConfirmDialog, Notice, type Tone } from '../ui/primitives';

export const PROVIDERS: Array<{ id: IdentityProvider; name: string; Icon: typeof GitHubMark }> = [
  { id: 'github', name: 'GitHub', Icon: GitHubMark },
  { id: 'gitlab', name: 'GitLab', Icon: GitLabMark },
];

export const IDENTITY_STATUS: Record<IdentityStatus, { label: string; text: string; tone: Tone }> = {
  not_started: { label: 'Not connected', text: 'Connect GitHub or GitLab to create API keys and webhooks. One of them is enough.', tone: 'neutral' },
  pending: { label: 'In progress', text: 'Finish signing in on the GitHub or GitLab page, or start again here.', tone: 'moderate' },
  verified: { label: 'Verified', text: 'Your developer identity is verified.', tone: 'low' },
  failed: { label: 'Not completed', text: 'Verification could not be completed. You can try again.', tone: 'elevated' },
  disconnected: { label: 'Disconnected', text: 'Your developer identity has been disconnected. Connect an account again to use your API keys.', tone: 'elevated' },
  requires_reverification: { label: 'Verify again', text: 'Reconnect your developer account to restore verification. Your API keys are refused until then.', tone: 'elevated' },
};

/** How the visit to GitHub or GitLab ended, from the address the server sent the browser to. */
const RESULT: Record<string, { text: string; tone: 'low' | 'neutral' | 'elevated' | 'critical' }> = {
  connected: { text: 'Your account is connected and your developer identity is verified.', tone: 'low' },
  cancelled: { text: 'You cancelled. Nothing was connected.', tone: 'neutral' },
  expired: { text: 'This verification link has expired or was already used. Start again.', tone: 'elevated' },
  signed_out: { text: 'You were signed out of ChekueIT while verifying. Start again.', tone: 'elevated' },
  in_use: { text: 'That account is already connected to another ChekueIT account. Disconnect it there first, or use a different one.', tone: 'critical' },
  other_account: { text: 'You already connected a different account from this provider. Disconnect it first.', tone: 'elevated' },
  not_active: { text: 'That account is blocked or not active, so it cannot be used.', tone: 'critical' },
  provider_error: { text: 'The provider did not answer as expected. Wait a moment and try again.', tone: 'critical' },
};

export function IdentityTab({ identity, result, onChanged, onLater }: { identity: DevIdentity; result?: string; onChanged: (next: DevIdentity) => void; onLater: () => void }) {
  const [busy, setBusy] = useState<IdentityProvider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<IdentityProvider | null>(null);
  const [changed, setChanged] = useState(false);
  const nameOf = (id: IdentityProvider | null) => PROVIDERS.find((p) => p.id === id)?.name ?? '';
  // "Connected" in an old address means nothing once the account is gone.
  const outcome = !changed && result && !(result === 'connected' && identity.status !== 'verified') ? RESULT[result] : undefined;
  const state = IDENTITY_STATUS[identity.status];
  const exempt = identity.allowed && identity.status !== 'verified';

  const connect = async (provider: IdentityProvider) => {
    setBusy(provider);
    setError(null);
    try {
      window.location.assign((await developerIdentity.connect(provider)).url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setBusy(null);
    }
  };
  const disconnect = async () => {
    const provider = removing!;
    setBusy(provider);
    setError(null);
    try {
      onChanged(await developerIdentity.disconnect(provider));
      setChanged(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
      setRemoving(null);
    }
  };

  return (
    <Card>
      <CardHeader title="Developer Identity & Verification" description="Show that you are a developer by signing in to your GitHub or GitLab account." action={<Badge tone={state.tone}>{state.label}</Badge>} />
      <p className="mt-3 text-sm text-ink">{exempt ? 'Your account can already use the API. Connecting an account here is optional.' : state.text}</p>
      <div className="mt-4 space-y-3" aria-live="polite">
        {outcome && <Notice tone={outcome.tone} icon={outcome.tone === 'low' ? CheckCircle2 : AlertTriangle}>{outcome.text}</Notice>}
        {error && <Notice tone="critical" icon={AlertTriangle}>{error}</Notice>}
      </div>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {PROVIDERS.map(({ id, name, Icon }) => {
          const c = identity.connections.find((x) => x.provider === id);
          const available = identity.available.includes(id);
          const again = c && identity.status === 'requires_reverification';
          return (
            <li key={id} className="py-4 flex flex-wrap items-center gap-x-3 gap-y-3">
              <ProviderPicture url={c?.avatarUrl ?? null} Icon={Icon} />
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm font-medium text-ink">{name}</p>
                {c ? (
                  <p className="text-[13px] text-ink-muted">
                    {c.profileUrl ? (
                      <a href={c.profileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand wrap-anywhere" translate="no">@{c.username}<ArrowUpRight className="size-3.5 shrink-0" /></a>
                    ) : (
                      <span translate="no">@{c.username}</span>
                    )}
                    <span className="block">Verified on {day(c.verifiedAtIso)}</span>
                  </p>
                ) : (
                  <p className="text-[13px] text-ink-muted">{available ? 'Not connected' : 'Not available yet'}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {(!c || again) && (
                  <Button size="sm" variant={identity.connections.length && !again ? 'secondary' : 'primary'} disabled={!available || busy !== null} loading={busy === id && removing === null} onClick={() => void connect(id)}>
                    {again ? 'Reconnect' : `Continue with ${name}`}
                  </Button>
                )}
                {c && <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setRemoving(id)}>Disconnect</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-[13px] leading-5 text-ink-muted">
        We read your public profile only: username, name, picture, profile link and public email address. Your source code and private repositories are not accessed, and we do not keep access to your account.
      </p>
      {!identity.allowed && (
        <div className="mt-4">
          <Button size="sm" variant="ghost" iconRight={ArrowRight} onClick={onLater}>Do this later</Button>
        </div>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Disconnect ${nameOf(removing)}?`}
        description={identity.connections.length > 1 || exempt ? 'You can connect it again at any time.' : 'Your API keys stop working until you connect an account again. Keys and webhooks are kept.'}
        confirmLabel="Disconnect"
        busy={busy !== null}
        onConfirm={() => void disconnect()}
        onCancel={() => setRemoving(null)}
      />
    </Card>
  );
}

function ProviderPicture({ url, Icon }: { url: string | null; Icon: typeof GitHubMark }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="size-10 shrink-0 rounded-full bg-sunken text-ink flex items-center justify-center overflow-hidden">
      {url && !broken ? <img src={url} alt="" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setBroken(true)} /> : <Icon className="size-5" />}
    </span>
  );
}
