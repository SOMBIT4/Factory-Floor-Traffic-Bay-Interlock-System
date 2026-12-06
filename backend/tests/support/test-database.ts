import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import {
  assertConnectedToTestDatabase,
  assertSafeTestDatabaseUrl,
  type VerifiedTestDatabase,
} from './test-database-guard.js';

export const BACKEND_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Loads backend/.env (if present) without overriding variables already set in the shell. */
export function loadLocalEnvFile(): void {
  const envFile = `${BACKEND_ROOT}.env`;
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

/** Resolves TEST_DATABASE_URL and runs both guard checks, the second one on a live connection. */
export async function verifyTestDatabase(): Promise<VerifiedTestDatabase> {
  loadLocalEnvFile();
  const verified = assertSafeTestDatabaseUrl(
    process.env.TEST_DATABASE_URL,
    process.env.DATABASE_URL,
  );

  const client = new pg.Client({ connectionString: verified.url, connectionTimeoutMillis: 5_000 });
  try {
    await client.connect();
    const result = await client.query<{ name: string }>('SELECT current_database() AS name');
    assertConnectedToTestDatabase(result.rows[0]?.name ?? '');
  } catch (error) {
    if (error instanceof Error && error.name === 'UnsafeTestDatabaseError') throw error;
    throw new Error(
      `Cannot connect to test database "${verified.databaseName}". Is PostgreSQL running ` +
        '(docker compose up -d postgres) and does the database exist? See README "Test database".',
      { cause: error },
    );
  } finally {
    await client.end().catch(() => undefined);
  }

  return verified;
}

/** Applies pending migrations to the verified test database. Non-destructive. */
export function migrateTestDatabase(database: VerifiedTestDatabase): string {
  return execFileSync(
    process.execPath,
    [`${BACKEND_ROOT}node_modules/prisma/build/index.js`, 'migrate', 'deploy'],
    {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: database.url },
      encoding: 'utf8',
      stdio: 'pipe',
    },
  );
}
