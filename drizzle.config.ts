import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

/**
 * Migrations are file-first:
 *   1. Edit src/server/db/schema.ts
 *   2. npm run db:generate   -> new SQL file in ./drizzle (review and commit it)
 *   3. npm run db:migrate    -> applies pending files (STAGING ONLY; production
 *      is applied by the CTO). Never edit an applied migration file.
 * `generate` needs no database connection; `migrate` uses scripts/migrate.ts.
 */
export default defineConfig({
  dialect: 'mysql',
  schema: './src/server/db/schema.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
