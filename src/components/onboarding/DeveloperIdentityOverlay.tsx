import { useEffect, useRef } from 'react';
import { developerIdentity } from '../../lib/developerApi';
import { ConnectStep } from '../developer/ConnectStep';
import { IDENTITY_STATUS } from '../developer/IdentityTab';
import { LoadGate, useLoad } from '../organization/shared';
import { LogoMark } from '../shell/Shell';
import { Button } from '../ui/primitives';

/**
 * Covers the app for a Developer account without a connected GitHub or GitLab
 * account. It can't be closed; the person can sign out, and staff can go on to
 * Administration. The server refuses the developer routes in any case.
 */
export function DeveloperIdentityOverlay({ result, onAdministration, onSignOut }: { result?: string; onAdministration?: () => void; onSignOut: () => void }) {
  const { data, error, reload } = useLoad(() => developerIdentity.get(), []);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    title.current?.focus();
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  const again = data?.status === 'disconnected' || data?.status === 'requires_reverification';
  return (
    <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-6" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dev-identity-title"
        aria-describedby="dev-identity-text"
        className="w-full sm:max-w-md max-h-dvh overflow-y-auto bg-canvas rounded-t-3xl sm:rounded-3xl border border-line px-5 sm:px-8 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-3">
          <LogoMark />
          <Button size="sm" variant="ghost" onClick={onSignOut}>Sign out</Button>
        </div>
        <h2 id="dev-identity-title" ref={title} tabIndex={-1} className="text-xl font-semibold text-ink mt-5 outline-none">
          {again ? 'Verify your developer identity again' : 'One more step to access your Developer account'}
        </h2>
        <div id="dev-identity-text" className="text-sm text-ink-muted mt-2 mb-5 space-y-2">
          {again ? (
            <p>{IDENTITY_STATUS[data.status].text}</p>
          ) : (
            <>
              <p>Welcome back! To strengthen account security and verify your developer identity, ChekueIT now requires Developer accounts to connect a GitHub or GitLab account.</p>
              <p>Connect your preferred developer account to continue.</p>
            </>
          )}
        </div>
        {data ? (
          <ConnectStep available={data.available} result={result} />
        ) : (
          <LoadGate error={error} onRetry={reload} />
        )}
        {onAdministration && <Button variant="ghost" className="w-full mt-3" onClick={onAdministration}>Administration</Button>}
      </div>
    </div>
  );
}
