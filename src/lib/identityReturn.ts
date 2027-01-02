/**
 * The trip to GitHub or GitLab and back leaves the app. This remembers, in this
 * tab only, where the person was. It decides which screen opens, never what is
 * allowed: that always comes from the server.
 */
const KEY = 'chekueit_identity_return';
const PAGE = /^#\/integrations\/identity\/([a-z_]{1,40})$/;

export interface IdentityReturn {
  /** How the visit ended: 'connected', 'cancelled', ... */
  result: string;
  /** Page to go back to. */
  to: string;
  /** Left from the account setup, which continues. */
  setup: boolean;
}

export function rememberReturn(setup: boolean): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ to: window.location.hash, setup }));
  } catch {
    // Storage is blocked: they come back to the Identity page.
  }
}

function read(): IdentityReturn | null {
  const result = PAGE.exec(window.location.hash)?.[1];
  let saved: { to?: unknown; setup?: unknown } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as typeof saved;
    if (result) sessionStorage.removeItem(KEY);
  } catch {
    // Nothing readable was saved.
  }
  if (!result) return null;
  const to = typeof saved.to === 'string' && /^#\/[a-z]/.test(saved.to) && !PAGE.test(saved.to) ? saved.to : '#/integrations';
  return { result, to: to === '#/dashboard' ? '#/integrations' : to, setup: saved.setup === true };
}

/** Read once, as the app loads, before anything changes the address. */
export const identityReturn = read();
