import { describe, expect, it } from 'vitest';

import { loadEnv } from '../../../src/config/env.js';

const DATABASE_URL = 'postgresql://factory:s3cret-password@localhost:5432/factory_traffic';

describe('loadEnv', () => {
  it('applies safe defaults when only DATABASE_URL is set', () => {
    expect(loadEnv({ DATABASE_URL })).toEqual({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: 4000,
      SHUTDOWN_TIMEOUT_MS: 10_000,
      DATABASE_URL,
      DATABASE_POOL_MAX: 10,
      LOG_LEVEL: 'info',
      CORS_ORIGIN: ['http://localhost:3000'],
    });
  });

  it('coerces numeric values from strings', () => {
    const env = loadEnv({
      DATABASE_URL,
      PORT: '4100',
      NODE_ENV: 'production',
      DATABASE_POOL_MAX: '5',
    });

    expect(env.PORT).toBe(4100);
    expect(env.NODE_ENV).toBe('production');
    expect(env.DATABASE_POOL_MAX).toBe(5);
  });

  it.each([['0'], ['70000'], ['abc'], ['40.5']])('rejects invalid PORT %s', (port) => {
    expect(() => loadEnv({ DATABASE_URL, PORT: port })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadEnv({ DATABASE_URL, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-PostgreSQL DATABASE_URL without echoing its value', () => {
    const url = 'mysql://root:topsecret@localhost/db';

    let message = '';
    try {
      loadEnv({ DATABASE_URL: url });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toMatch(/DATABASE_URL must be a postgresql:\/\/ connection URL/);
    expect(message).not.toContain('topsecret');
  });

  it.each([['0'], ['51'], ['2.5']])('rejects DATABASE_POOL_MAX %s', (value) => {
    expect(() => loadEnv({ DATABASE_URL, DATABASE_POOL_MAX: value })).toThrow(/DATABASE_POOL_MAX/);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    expect(() => loadEnv({ DATABASE_URL, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });

  it('parses a comma-separated CORS_ORIGIN list', () => {
    const env = loadEnv({
      DATABASE_URL,
      CORS_ORIGIN: 'http://localhost:3000, http://127.0.0.1:3000',
    });

    expect(env.CORS_ORIGIN).toEqual(['http://localhost:3000', 'http://127.0.0.1:3000']);
  });

  it('rejects an invalid CORS origin', () => {
    expect(() => loadEnv({ DATABASE_URL, CORS_ORIGIN: 'not a url' })).toThrow(/CORS_ORIGIN/);
  });
});
