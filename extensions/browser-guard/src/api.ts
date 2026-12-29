/** Calls to ChekueIT. Every one carries this browser's own token, and the server checks the plan again each time. */
import type { GuardAccess, GuardAccount } from '../../../src/shared/browserGuard.ts';
import { SERVER } from './config.ts';
import { local, saveLocal } from './state.ts';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

export async function forget(): Promise<void> {
  await chrome.storage.local.remove(['auth', 'snapshot', 'blocklist']);
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; anonymous?: boolean; timeoutMs?: number } = {}): Promise<T> {
  const { auth } = await local('auth');
  if (!init.anonymous && !auth) throw new ApiError('Connect your ChekueIT account first.', 401, 'extension_unlinked');
  let res: Response;
  try {
    res = await fetch(`${SERVER}/api/extension${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init.anonymous ? {} : { Authorization: `Bearer ${auth!.token}` }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
  } catch {
    throw new ApiError('ChekueIT could not be reached, so nothing was checked. Try again in a moment.', 0, 'network');
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; code?: string; access?: GuardAccess }) | null;
  if (res.ok && data) return data;
  const code = data?.code ?? '';
  if (!init.anonymous) {
    // Someone may have connected again while this was on its way.
    const same = (await local('auth')).auth?.token === auth!.token;
    if (same && res.status === 401 && code === 'extension_unlinked') await forget();
    if (same && res.status === 403 && code === 'subscription_required' && data?.access) await locked(data.access);
  }
  throw new ApiError(data?.error || 'ChekueIT could not finish this just now, so nothing was checked.', res.status, code);
}

async function locked(access: GuardAccess): Promise<void> {
  const { snapshot } = await local('snapshot');
  if (snapshot) await saveLocal({ snapshot: { at: Date.now(), data: { ...snapshot.data, access, usage: null } } });
  await chrome.storage.local.remove('blocklist');
}

/** Asks the server who is connected and what their plan allows now. */
export async function loadAccount(): Promise<GuardAccount> {
  const data = await api<GuardAccount>('/me');
  await saveLocal({ snapshot: { data, at: Date.now() } });
  if (!data.access.allowed) await chrome.storage.local.remove('blocklist');
  return data;
}
