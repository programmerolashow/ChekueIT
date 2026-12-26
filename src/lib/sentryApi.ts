/** Client for Sentry (POST /api/assistant/message, /api/data/assistant/*). */
import { getAuthToken } from './auth';
import type { SentryConversationSummary, SentryMessage, SentryToolResult } from '../types/assistant';

export class SentryApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown; requireAuth?: boolean } = {}): Promise<T> {
  const token = await getAuthToken().catch(() => null);
  if (init.requireAuth && !token) throw new SentryApiError('Sign in to see saved conversations.', 401);
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new SentryApiError(data.error || `Request failed (HTTP ${res.status}).`, res.status);
  return data;
}

export interface SentryReply {
  reply: string;
  followups: string[];
  toolResults: SentryToolResult[];
  usedAi: boolean;
  conversationId: string | null;
  quotaReached: boolean;
  messages: SentryUsage | null;
}

/** Sentry messages this month, team allowance included. null limit = no limit. */
export interface SentryUsage { used: number; limit: number | null; remaining: number | null; resetsAtIso: string }

export const sentryApi = {
  usage: () => call<{ sentry: SentryUsage }>('/api/data/me/usage', { requireAuth: true }).then((r) => r.sentry),
  send: (p: { message: string; qrPayload?: string; conversationId?: string | null; history?: Array<Pick<SentryMessage, 'role' | 'content'>> }) =>
    call<SentryReply>('/api/assistant/message', { method: 'POST', body: p }),
  conversations: () => call<{ conversations: SentryConversationSummary[] }>('/api/data/assistant/conversations', { requireAuth: true }),
  conversation: (id: string) => call<{ id: string; title: string; messages: SentryMessage[] }>(`/api/data/assistant/conversations/${id}`, { requireAuth: true }),
  remove: (id: string) => call<{ ok: true }>(`/api/data/assistant/conversations/${id}`, { method: 'DELETE', requireAuth: true }),
};
