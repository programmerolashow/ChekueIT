/**
 * Applies pending SQL files in ./migrations, in name order, each in its own
 * transaction, and records them in schema_migrations. Applied files are frozen:
 * add a new numbered file instead of editing one.
 *
 *   npm run db:migrate          (reads DATABASE_URL from .env)
 */
import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from '@neondatabase/serverless';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (.env).');
  process.exit(1);
}

const dir = join(process.cwd(), 'migrations');
const pool = new Pool({ connectionString: url });

async function main() {
  const client = await pool.connect();
  try {
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())'
    );
    const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    const pending = readdirSync(dir).filter((f) => f.endsWith('.sql') && !applied.has(f)).sort();
    if (!pending.length) {
      console.log('No pending migrations.');
      return;
    }
    for (const file of pending) {
      console.log(`Applying ${file} ...`);
      await client.query('BEGIN');
      try {
        await client.query(readFileSync(join(dir, file), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`${file} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    console.log(`Applied ${pending.length} migration(s).`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
