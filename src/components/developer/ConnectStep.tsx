/** The GitHub and GitLab buttons, with what went wrong last time. Used in the account setup and on the screen existing developers see. */
import type { DevIdentity } from '../../lib/developerApi';
import { AlertTriangle } from '../ui/icons';
import { Button, Notice } from '../ui/primitives';
import { PROVIDERS, RESULT } from './IdentityTab';
import { useConnect } from './useConnect';

export function ConnectStep({ available, result, setup }: { available: DevIdentity['available']; result?: string; setup?: boolean }) {
  const { busy, error, connect } = useConnect(setup);
  const last = result && result !== 'connected' ? RESULT[result] : undefined;
  return (
    <div className="space-y-4">
      <div aria-live="polite">
        {error ? <Notice tone="critical" icon={AlertTriangle}>{error}</Notice> : last ? <Notice tone={last.tone} icon={AlertTriangle}>{last.text}</Notice> : null}
      </div>
      {available.length === 0 && <Notice tone="elevated" icon={AlertTriangle}>Connecting GitHub or GitLab is not available right now. Try again later.</Notice>}
      <div className="space-y-3">
        {PROVIDERS.map(({ id, name, Icon }) => (
          <Button key={id} variant="secondary" icon={Icon} className="w-full" disabled={busy !== null || !available.includes(id)} loading={busy === id} onClick={() => void connect(id)}>
            {`Continue with ${name}`}
          </Button>
        ))}
      </div>
      <p className="text-[13px] leading-5 text-ink-muted">
        We read your public profile only: username, name, picture, profile link and public email address. Your source code and private repositories are not accessed, and we do not keep access to your account.
      </p>
    </div>
  );
}
