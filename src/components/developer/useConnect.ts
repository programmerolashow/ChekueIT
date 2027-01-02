import { useEffect, useState } from 'react';
import { developerIdentity, type IdentityProvider } from '../../lib/developerApi';
import { rememberReturn } from '../../lib/identityReturn';

/** Sends the browser to GitHub or GitLab. `busy` is the one being opened. `setup`: part of the account setup, which continues afterwards. */
export function useConnect(setup = false) {
  const [busy, setBusy] = useState<IdentityProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Coming back with the browser's Back button: the buttons work again.
    const onShow = () => setBusy(null);
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const connect = async (provider: IdentityProvider) => {
    setBusy(provider);
    setError(null);
    try {
      const { url } = await developerIdentity.connect(provider);
      rememberReturn(setup);
      window.location.assign(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setBusy(null);
    }
  };
  return { busy, setBusy, error, setError, connect };
}
