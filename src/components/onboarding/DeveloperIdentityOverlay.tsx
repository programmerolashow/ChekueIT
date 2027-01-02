import { useEffect, useRef, useState } from 'react';
import { developerIdentity, type DevIdentity, type IdentityProvider } from '../../lib/developerApi';
import { currentHashIsIdentity, identityAsked } from '../../lib/identityPrompt';
import { IDENTITY_STATUS, PROVIDERS } from '../developer/IdentityTab';
import { LogoMark } from '../shell/Shell';
import { AlertTriangle, ArrowRight } from '../ui/icons';
import { Button, Notice } from '../ui/primitives';

/**
 * Asks developers who are not verified to connect GitHub or GitLab. It can be
 * put off until they open ChekueIT again; the server refuses keys and webhooks
 * until then, whatever happens here.
 */
export function DeveloperIdentityOverlay({ uid, onOpenChange }: { uid: string; onOpenChange: (open: boolean) => void }) {
  const [identity, setIdentity] = useState<DevIdentity | null>(null);
  const [busy, setBusy] = useState<IdentityProvider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const open = identity !== null;

  useEffect(() => {
    // The Identity page already asks.
    if (currentHashIsIdentity()) identityAsked.set(uid);
    if (identityAsked.get(uid)) return;
    let gone = false;
    developerIdentity
      .get()
      // Nothing to offer when neither provider is set up.
      .then((d) => !gone && !d.allowed && d.available.length > 0 && !currentHashIsIdentity() && setIdentity(d))
      .catch(() => undefined); // The Developers page still shows it.
    return () => {
      gone = true;
    };
  }, [uid]);

  const later = () => {
    identityAsked.set(uid);
    setIdentity(null);
  };

  useEffect(() => {
    if (!open) return;
    onOpenChange(true);
    title.current?.focus();
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && later();
    // Coming back from GitHub with the browser's Back button: the buttons work again.
    const onShow = () => setBusy(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pageshow', onShow);
    return () => {
      onOpenChange(false);
      document.body.style.overflow = before;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pageshow', onShow);
    };
  }, [open]);

  if (!identity) return null;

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

  return (
    <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-6" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dev-identity-title"
        aria-describedby="dev-identity-text"
        className="w-full sm:max-w-md max-h-dvh overflow-y-auto bg-canvas rounded-t-3xl sm:rounded-3xl border border-line px-5 sm:px-8 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <LogoMark />
        <h2 id="dev-identity-title" ref={title} tabIndex={-1} className="text-xl font-semibold text-ink mt-5 outline-none">Verify your developer identity</h2>
        <p id="dev-identity-text" className="text-sm text-ink-muted mt-1">
          {identity.status === 'requires_reverification' ? IDENTITY_STATUS.requires_reverification.text : 'Verify your developer identity with GitHub or GitLab to create and use API keys and webhooks.'}
        </p>
        {error && <div className="mt-4" role="alert"><Notice tone="critical" icon={AlertTriangle}>{error}</Notice></div>}
        <div className="mt-6 space-y-3">
          {PROVIDERS.filter((p) => identity.available.includes(p.id)).map(({ id, name, Icon }) => (
            <Button key={id} variant="secondary" icon={Icon} className="w-full" disabled={busy !== null} loading={busy === id} onClick={() => void connect(id)}>
              {`Continue with ${name}`}
            </Button>
          ))}
        </div>
        <p className="mt-4 text-[13px] leading-5 text-ink-muted">
          We read your public profile only: username, name, picture, profile link and public email address. Your source code and private repositories are not accessed, and we do not keep access to your account.
        </p>
        <Button variant="ghost" iconRight={ArrowRight} className="w-full mt-3" disabled={busy !== null} onClick={later}>Do this later</Button>
      </div>
    </div>
  );
}
