import { randomUUID } from 'node:crypto';

import { pino } from 'pino';

import { buildApplication, type Application } from '../../src/composition-root.js';
import { loadEnv } from '../../src/config/env.js';
import { FakeClock, ManualScheduler } from './fake-time.js';
import { assertSafeTestDatabaseUrl } from './test-database-guard.js';

export const silentLogger = pino({ level: 'silent' });

export interface TestApplication extends Application {
  readonly clock: FakeClock;
  readonly timers: ManualScheduler;
}

/**
 * The real application wired to the test database (DATABASE_URL set by setup/database-env.ts),
 * with a fake clock and manual timers: nothing time-based happens until a test calls
 * `timers.advance(ms)`. The periodic sweep is not started (call `control.sweep()` explicitly).
 */
export function createTestApplication(envOverrides: NodeJS.ProcessEnv = {}): TestApplication {
  const env = loadEnv({ ...process.env, ...envOverrides });
  assertSafeTestDatabaseUrl(env.DATABASE_URL);
  const clock = new FakeClock();
  const timers = new ManualScheduler(clock);
  const application = buildApplication(env, silentLogger, { clock, scheduler: timers });
  return { ...application, clock, timers };
}

/** Unique, valid junction id so tests never collide and never need to delete data. */
export function uniqueJunctionId(prefix = 'T'): string {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
}
