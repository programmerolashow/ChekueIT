import { createAuthClient } from '@neon/auth';
import { BetterAuthVanillaAdapter } from '@neon/auth/vanilla/adapters';

/**
 * Neon Auth (Managed Better Auth). The auth URL is fetched at runtime from
 * GET /api/public-config, so nothing is compiled into the bundle and one build
 * serves every environment. Call initAuth() before rendering.
 */
function makeClient(url: string) {
  return createAuthClient(url, {
    // The auth server is on *.neon.tech, so the session cookie is cross-origin.
    adapter: BetterAuthVanillaAdapter({ fetchOptions: { credentials: 'include' } }),
  });
}

export let authClient: ReturnType<typeof makeClient>;

/** The signed-in user, shaped like the fields the app used from Firebase's User. */
export interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}

/** The server has "Read phone numbers from Google" turned on. */
let askGoogleForPhone = false;

let initPromise: Promise<void> | null = null;

export function initAuth(): Promise<void> {
  initPromise ??= (async () => {
    const res = await fetch('/api/public-config', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('ChekueIT could not load. Check your connection and try again.');
    const data = (await res.json()) as { neonAuthUrl?: string | null; googlePhone?: boolean };
    if (!data.neonAuthUrl) throw new Error('Sign-in is not available right now. Please try again later.');
    askGoogleForPhone = data.googlePhone === true;
    authClient = makeClient(data.neonAuthUrl);
  })();
  return initPromise;
}

/** Current user and a fresh JWT for the Worker API, or nulls when signed out. */
export async function getCurrentSession(): Promise<{ user: AppUser; token: string } | null> {
  const { data } = await authClient.getSession();
  const u = data?.user;
  const token = data?.session?.token;
  if (!u || !token) return null;
  return {
    token,
    user: {
      uid: u.id,
      email: u.email ?? null,
      displayName: u.name || null,
      emailVerified: Boolean(u.emailVerified),
    },
  };
}

/** Bearer token for API calls; null when signed out. Cached and refreshed by the SDK. */
export async function getAuthToken(): Promise<string | null> {
  try {
    return (await getCurrentSession())?.token ?? null;
  } catch {
    return null;
  }
}

export async function signInWithGoogle(): Promise<void> {
  const { error } = await authClient.signIn.social({
    provider: 'google',
    callbackURL: window.location.href,
    ...(askGoogleForPhone ? { scopes: ['https://www.googleapis.com/auth/user.phonenumbers.read'] } : {}),
  });
  if (error) throw new Error(error.message || 'Google sign-in failed.');
}

/** Short-lived Google token for the signed-in user, sent once to the Worker to read their phone number. */
export async function getGoogleAccessToken(): Promise<string | null> {
  const { data: accounts } = await authClient.listAccounts();
  const google = accounts?.find((a) => a.providerId === 'google');
  if (!google) return null;
  // accountId here is Neon Auth's own id for the linked account, not the Google id.
  const { data } = await authClient.getAccessToken({ accountId: google.id });
  return data?.accessToken ?? null;
}

export async function signOutUser(): Promise<void> {
  await authClient.signOut();
}
