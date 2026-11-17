/**
 * Applies pending SQL migrations from ./drizzle to the configured database.
 * Usage: npm run db:migrate   (reads DATABASE_URL or CLOUD_SQL_SOCKET_PATH from .env)
 *
 * Refuses to run when DB_ENV=production: production migrations are applied by
 * the CTO, never from a developer machine or CI job.
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import mysql from 'mysql2/promise';
import { buildPoolOptions } from '../src/server/db/client.ts';

async function main() {
  if ((process.env.DB_ENV ?? '').toLowerCase() === 'production') {
    console.error('Refusing to migrate: DB_ENV=production. Production migrations are applied by the CTO.');
    process.exit(1);
  }
  const options = buildPoolOptions();
  const target = options.socketPath ?? `${options.host}:${options.port}`;
  console.log(`Applying migrations to ${target}/${options.database} (DB_ENV=${process.env.DB_ENV ?? 'unset'})…`);

  // Pool-only options are invalid on a single connection.
  const { connectionLimit: _l, waitForConnections: _w, ...connectionOptions } = options;
  const connection = await mysql.createConnection({ ...connectionOptions, multipleStatements: true });
  try {
    await migrate(drizzle(connection), { migrationsFolder: './drizzle' });
    console.log('Migrations applied.');
  } finally {
    await connection.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
