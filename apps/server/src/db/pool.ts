import { Pool } from 'pg';

export function createPgPool(connectionString: string): Pool {
  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1') ||
    connectionString.includes('sslmode=disable');

  return new Pool({
    connectionString,
    ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } })
  });
}
