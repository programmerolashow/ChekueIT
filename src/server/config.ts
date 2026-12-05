/**
 * Server configuration, read from the Worker's environment. On Cloudflare
 * Workers (nodejs_compat, compatibility date >= 2025-04-01) vars and secrets
 * are exposed on process.env. Locally they come from .env via the
 * Cloudflare Vite plugin; in production from `wrangler secret put`.
 *
 * Nothing here is bundled into the frontend. The browser receives only the
 * public Neon Auth URL via GET /api/public-config.
 */
function optional(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export const config = {
  env: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  /** Public origin users reach (e.g. https://app.chekueit.com). */
  appUrl: optional('APP_URL'),
  /** Neon Postgres connection string (server only). */
  databaseUrl: optional('DATABASE_URL'),
  neonAuth: {
    /** Managed Better Auth URL, e.g. https://ep-xxx.neonauth.<region>.aws.neon.tech/neondb/auth. Public. */
    baseUrl: optional('NEON_AUTH_BASE_URL')?.replace(/\/+$/, ''),
  },
} as const;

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
  if (!optional('GEMINI_API_KEY')) {
    console.warn('[config] GEMINI_API_KEY not set: AI checks disabled, document analysis unavailable.');
  }
}
