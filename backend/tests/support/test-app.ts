import { randomUUID } from 'node:crypto';

import { pino } from 'pino';

import { buildApplication, type Application } from '../../src/composition-root.js';
import { loadEnv } from '../../src/config/env.js';
import { assertSafeTestDatabaseUrl } from './test-database-guard.js';

export const silentLogger = pino({ level: 'silent' });

/** The real application wired to the test database (DATABASE_URL set by setup/database-env.ts). */
export function createTestApplication(overrides: NodeJS.ProcessEnv = {}): Application {
  const env = loadEnv({ ...process.env, ...overrides });
  assertSafeTestDatabaseUrl(env.DATABASE_URL);
  return buildApplication(env, silentLogger);
}

/** Unique, valid junction id so tests never collide and never need to delete data. */
export function uniqueJunctionId(prefix = 'T'): string {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
}
