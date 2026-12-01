import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
export const pool = new Pool(process.env.PGHOST
  ? {
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT ?? 5432),
      database: process.env.PGDATABASE ?? 'reviews',
      user: process.env.PGUSER ?? 'app',
      password: process.env.PGPASSWORD,
    }
  : { connectionString: process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/reviews' });
export const db = drizzle(pool, { schema });
