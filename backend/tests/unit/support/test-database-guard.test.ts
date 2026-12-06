import { describe, expect, it } from 'vitest';

import {
  assertConnectedToTestDatabase,
  assertSafeTestDatabaseUrl,
  UnsafeTestDatabaseError,
} from '../../support/test-database-guard.js';

const DEV_URL = 'postgresql://factory:pw@localhost:5432/factory_traffic';
const TEST_URL = 'postgresql://factory:pw@localhost:5432/factory_traffic_test';

describe('test database guard (INF-005)', () => {
  it('accepts a *_test database that differs from the application database', () => {
    expect(assertSafeTestDatabaseUrl(TEST_URL, DEV_URL)).toEqual({
      url: TEST_URL,
      databaseName: 'factory_traffic_test',
    });
  });

  it('accepts the postgres:// scheme', () => {
    const url = 'postgres://u:p@db:5432/other_test';

    expect(assertSafeTestDatabaseUrl(url).databaseName).toBe('other_test');
  });

  it.each([
    ['is missing', undefined],
    ['is blank', '   '],
    ['is the development database', DEV_URL],
    ['names the production-like database', 'postgresql://u:p@db:5432/factory_traffic_prod'],
    ['only contains "test" in the middle', 'postgresql://u:p@db:5432/test_factory_traffic'],
    ['has no database name', 'postgresql://u:p@localhost:5432/'],
    ['is not a URL', 'factory_traffic_test'],
    ['uses another protocol', 'mysql://u:p@localhost:3306/factory_traffic_test'],
  ])('rejects TEST_DATABASE_URL that %s', (_label, url) => {
    expect(() => assertSafeTestDatabaseUrl(url, DEV_URL)).toThrow(UnsafeTestDatabaseError);
  });

  it('rejects a test database with the same name as DATABASE_URL', () => {
    const sameName = 'postgresql://u:p@other-host:5432/factory_traffic_test';

    expect(() => assertSafeTestDatabaseUrl(TEST_URL, sameName)).toThrow(
      /same as the application database/,
    );
  });

  it('decodes percent-encoded database names before checking them', () => {
    const encoded = 'postgresql://u:p@localhost:5432/factory%5Ftraffic';

    expect(() => assertSafeTestDatabaseUrl(encoded)).toThrow(/does not end with "_test"/);
  });

  it('never includes credentials in its error messages', () => {
    const url = 'postgresql://factory:hunter2@localhost:5432/factory_traffic';

    expect(() => assertSafeTestDatabaseUrl(url)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('hunter2') as string }),
    );
  });

  it('verifies the database name reported by the server after connecting', () => {
    expect(() => {
      assertConnectedToTestDatabase('factory_traffic_test');
    }).not.toThrow();
    expect(() => {
      assertConnectedToTestDatabase('factory_traffic');
    }).toThrow(UnsafeTestDatabaseError);
  });
});
