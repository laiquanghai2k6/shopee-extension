import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool } from './db';

const migrations = [
  {
    file: '0000_init.sql',
    installed: `SELECT to_regclass('public.users') IS NOT NULL
      AND to_regclass('public.products') IS NOT NULL
      AND to_regclass('public.reviews') IS NOT NULL
      AND to_regclass('public.analyses') IS NOT NULL
      AND to_regclass('public.idempotency_keys') IS NOT NULL AS value`,
  },
  {
    file: '0001_google_accounts.sql',
    installed: `SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'google_sub'
    ) AS value`,
  },
  {
    file: '0002_recommendation_profiles.sql',
    installed: `SELECT to_regclass('public.recommendation_profiles') IS NOT NULL AS value`,
  },
];

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(739201)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const migration of migrations) {
      const { file, installed } = migration;
      const exists = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
      if (!exists.rowCount) {
        const priorSchema = await client.query<{ value: boolean }>(installed);
        if (!priorSchema.rows[0]?.value) {
          await client.query(readFileSync(join(__dirname, '..', 'drizzle', file), 'utf8'));
        }
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
      }
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); await pool.end(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
