import { describe, expect, it } from 'vitest';

import { loadEnv } from '../../../src/config/env.js';

describe('loadEnv', () => {
  it('applies safe defaults when variables are absent', () => {
    expect(loadEnv({})).toEqual({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: 4000,
      SHUTDOWN_TIMEOUT_MS: 10_000,
    });
  });

  it('coerces numeric values from strings', () => {
    const env = loadEnv({ PORT: '4100', NODE_ENV: 'production' });

    expect(env.PORT).toBe(4100);
    expect(env.NODE_ENV).toBe('production');
  });

  it.each([['0'], ['70000'], ['abc'], ['40.5']])('rejects invalid PORT %s', (port) => {
    expect(() => loadEnv({ PORT: port })).toThrow(/Invalid environment configuration/);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadEnv({ NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });
});
