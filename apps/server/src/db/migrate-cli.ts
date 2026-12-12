import 'dotenv/config';
import { Pool } from 'pg';
import { runMigrations } from './migrator.js';

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to run migrations.');
  }
  const pool = new Pool({ connectionString });
  try {
    const applied = await runMigrations(pool);
    console.log('Migrations complete:', applied.length ? applied : 'up to date');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
