/**
 * Server configuration, read from the Worker's environment. On Cloudflare
 * Workers (nodejs_compat, compatibility date >= 2025-04-01) vars and secrets
 * are exposed on process.env. Locally they come from .env via the
 * Cloudflare Vite plugin; in production from `wrangler secret put`.
 *
 * Nothing here is bundled into the frontend. The browser receives only the
 * public Neon Auth URL via GET /api/public-config.
 */
import { geminiKeys } from './geminiClient.ts';
function optional(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export const config = {
  env: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  /** Public origin users reach (e.g. https://chekueit.digital). */
  appUrl: optional('APP_URL'),
  /** Neon Postgres connection string (server only). */
  databaseUrl: optional('DATABASE_URL'),
  neonAuth: {
    /** Managed Better Auth URL, e.g. https://ep-xxx.neonauth.<region>.aws.neon.tech/neondb/auth. Public. */
    baseUrl: optional('NEON_AUTH_BASE_URL')?.replace(/\/+$/, ''),
  },
} as const;

/**
 * The public origin for links (emails, payment callbacks). APP_URL may list
 * several origins separated by commas (e.g. local and deployed): the request's
 * own origin is used when it is one of them, else the first https one.
 */
export function publicOrigin(requestUrl?: string): string {
  const list = (config.appUrl ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => /^https?:\/\/[^/]+$/.test(s));
  const own = requestUrl ? new URL(requestUrl).origin : null;
  if (own && (list.includes(own) || !list.length)) return own;
  return list.find((s) => s.startsWith('https://')) ?? list[0] ?? own ?? 'http://localhost:3000';
}

/** Fails fast at boot with a readable list instead of a cryptic runtime error later. */
export function assertRequiredConfig(): void {
  const missing: string[] = [];
  if (!config.databaseUrl) missing.push('DATABASE_URL');
  if (!config.neonAuth.baseUrl) missing.push('NEON_AUTH_BASE_URL');
  if (config.env === 'production') {
    const secret = optional('REPORT_SIGNING_SECRET');
    if (!secret) missing.push('REPORT_SIGNING_SECRET');
    else if (secret.length < 32) missing.push('REPORT_SIGNING_SECRET (must be at least 32 characters)');
  }
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}. See .env.example.`);
  }
  // Not fatal: URL analysis falls back to deterministic checks and document
  // analysis returns a clear error, but the app (sign-in, history) still works.
  if (!geminiKeys().length) {
    console.warn('[config] GEMINI_API_KEY not set: AI checks disabled, document analysis unavailable.');
  }
}
