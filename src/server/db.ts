/**
 * Neon Postgres over HTTP (@neondatabase/serverless), Workers-compatible.
 * Secret: DATABASE_URL. Only the Worker connects; the browser never does.
 */
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { config } from './config.ts';

let client: NeonQueryFunction<false, false> | null = null;

export function isDbConfigured(): boolean {
  return Boolean(config.databaseUrl);
}

/** Tagged-template SQL: sql`SELECT ... WHERE id = ${id}` (values are always parameterised). */
export function db(): NeonQueryFunction<false, false> {
  if (!config.databaseUrl) throw new Error('DATABASE_URL is not set.');
  client ??= neon(config.databaseUrl);
  return client;
}
