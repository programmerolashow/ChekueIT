/** Remembers, until the tab is closed or the person signs out, that they were asked to verify their developer identity. */
const key = (uid: string) => `chekueit_dev_identity_asked_${uid}`;

export const identityAsked = {
  get(uid: string): boolean {
    try {
      return sessionStorage.getItem(key(uid)) === '1';
    } catch {
      return false;
    }
  },
  set(uid: string): void {
    try {
      sessionStorage.setItem(key(uid), '1');
    } catch {
      // Storage is blocked: they are asked again on the next load.
    }
  },
  clear(uid: string): void {
    try {
      sessionStorage.removeItem(key(uid));
    } catch {
      // Nothing was stored.
    }
  },
};

export const currentHashIsIdentity = () => window.location.hash.startsWith('#/integrations/identity');
