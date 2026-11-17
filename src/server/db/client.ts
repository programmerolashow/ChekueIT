import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import mysql, { type PoolOptions } from 'mysql2/promise';
import * as schema from './schema.ts';

/**
 * Pooled MySQL connection for Google Cloud SQL (MySQL 8).
 *
 * Connection options, in priority order:
 *  1. CLOUD_SQL_SOCKET_PATH=/cloudsql/<project>:<region>:<instance>  (Cloud Run
 *     with the Cloud SQL connection attached; traffic stays on Google's network)
 *     plus DB_USER / DB_PASSWORD / DB_NAME.
 *  2. DATABASE_URL=mysql://user:pass@host:3306/chekueit  (public or private IP).
 *     TLS is required unless DB_SSL=disable. Set DB_SSL_CA to the server CA PEM
 *     (Cloud SQL > Connections > Security > "Download server CA") to verify it.
 *
 * All timestamps are stored and read as UTC.
 */

export type Database = MySql2Database<typeof schema>;

let pool: mysql.Pool | null = null;
let database: Database | null = null;

export function buildPoolOptions(env: NodeJS.ProcessEnv = process.env): PoolOptions {
  const common: PoolOptions = {
    connectionLimit: Number(env.DB_POOL_SIZE) || 10,
    waitForConnections: true,
    enableKeepAlive: true,
    timezone: 'Z',
    dateStrings: false,
    supportBigNumbers: true,
  };

  if (env.CLOUD_SQL_SOCKET_PATH) {
    if (!env.DB_USER || !env.DB_NAME) {
      throw new Error('CLOUD_SQL_SOCKET_PATH requires DB_USER and DB_NAME (and DB_PASSWORD unless using IAM auth).');
    }
    return { ...common, socketPath: env.CLOUD_SQL_SOCKET_PATH, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME };
  }

  if (!env.DATABASE_URL) {
    throw new Error('Database not configured: set DATABASE_URL (or CLOUD_SQL_SOCKET_PATH + DB_USER + DB_NAME).');
  }
  const url = new URL(env.DATABASE_URL);
  if (url.protocol !== 'mysql:') throw new Error('DATABASE_URL must start with mysql://');

  const sslMode = (env.DB_SSL ?? 'require').toLowerCase();
  const ssl =
    sslMode === 'disable'
      ? undefined
      : env.DB_SSL_CA
      ? { ca: env.DB_SSL_CA.replace(/\\n/g, '\n'), rejectUnauthorized: true }
      : // Encrypted but unverified: acceptable only until DB_SSL_CA is configured.
        { rejectUnauthorized: false };

  return {
    ...common,
    host: url.hostname,
    port: Number(url.port) || 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    ssl,
  };
}

export function getDb(): Database {
  if (!database) {
    pool = mysql.createPool(buildPoolOptions());
    database = drizzle(pool, { schema, mode: 'default' });
  }
  return database;
}

export function isDatabaseConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.DATABASE_URL || env.CLOUD_SQL_SOCKET_PATH);
}

/** Lightweight connectivity check for /api/health. */
export async function pingDatabase(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    getDb();
    await pool!.query('SELECT 1');
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, error: err instanceof Error ? err.message : 'unknown' };
  }
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = null;
  database = null;
}
