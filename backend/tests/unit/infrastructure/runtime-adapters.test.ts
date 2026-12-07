import { Writable } from 'node:stream';

import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SystemClock } from '../../../src/infrastructure/clock/system-clock.js';
import { createLogger, REDACTED_PATHS } from '../../../src/infrastructure/logging/logger.js';
import { MaintenanceLoop } from '../../../src/infrastructure/timers/maintenance-loop.js';
import { silentLogger } from '../../support/test-app.js';

describe('createLogger', () => {
  it('builds a JSON logger at the configured level (no pretty transport outside development)', () => {
    const logger = createLogger({ LOG_LEVEL: 'warn', NODE_ENV: 'production' });

    expect(logger.level).toBe('warn');
    expect(logger.isLevelEnabled('info')).toBe(false);
  });

  it('redacts credentials and secrets wherever they appear', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const logger = pino({ redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' } }, sink);

    logger.info(
      {
        req: { headers: { authorization: 'Bearer abc', cookie: 'session=1', 'x-api-key': 'k' } },
        db: { password: 'hunter2', connectionString: 'postgresql://u:p@h/db' },
        DATABASE_URL: 'postgresql://u:p@h/db',
      },
      'request',
    );

    const line = lines.join('');
    expect(line).not.toMatch(/Bearer abc|session=1|hunter2|u:p@h/);
    expect(line).toContain('[REDACTED]');
  });
});

describe('SystemClock', () => {
  it('returns the current wall-clock time', () => {
    const before = Date.now();
    const now = new SystemClock().now().getTime();

    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });
});

describe('MaintenanceLoop', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs periodically, never overlaps, survives a failing run and stops cleanly', async () => {
    vi.useFakeTimers();
    let running = 0;
    let overlapped = false;
    let runs = 0;
    const loop = new MaintenanceLoop(
      async () => {
        runs += 1;
        if (running > 0) overlapped = true;
        running += 1;
        await new Promise((resolve) => setTimeout(resolve, 2_500)); // slower than the interval
        running -= 1;
        if (runs === 1) throw new Error('first sweep fails');
      },
      1_000,
      silentLogger,
    );

    loop.start();
    loop.start(); // idempotent
    await vi.advanceTimersByTimeAsync(10_000);
    loop.stop();
    const runsAtStop = runs;
    await vi.advanceTimersByTimeAsync(10_000);

    expect(runs).toBeGreaterThanOrEqual(2); // kept going after the failure
    expect(overlapped).toBe(false);
    expect(runs).toBe(runsAtStop); // nothing after stop
  });
});
