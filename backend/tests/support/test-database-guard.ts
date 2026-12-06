/**
 * Safety guard for everything that touches a database from tests or test tooling (INF-005).
 *
 * Integration tests, migrations against the test database and `npm run test:db:reset` must
 * never reach development or production data. They all call this guard first, and it fails
 * immediately unless the target is clearly a dedicated test database.
 * Messages name the database but never echo the URL, so credentials cannot leak.
 */

export class UnsafeTestDatabaseError extends Error {
  constructor(message: string) {
    super(`Refusing to use the database: ${message}`);
    this.name = 'UnsafeTestDatabaseError';
  }
}

export const TEST_DATABASE_SUFFIX = '_test';

export interface VerifiedTestDatabase {
  readonly url: string;
  readonly databaseName: string;
}

function databaseNameOf(url: string, variable: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeTestDatabaseError(`${variable} is not a valid URL`);
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new UnsafeTestDatabaseError(`${variable} must be a postgresql:// URL`);
  }
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (name.length === 0) {
    throw new UnsafeTestDatabaseError(`${variable} does not name a database`);
  }
  return name;
}

/**
 * Verifies the test database URL before any connection is made.
 * @param testUrl value of TEST_DATABASE_URL
 * @param developmentUrl value of DATABASE_URL (the application database), if configured
 */
export function assertSafeTestDatabaseUrl(
  testUrl: string | undefined,
  developmentUrl?: string,
): VerifiedTestDatabase {
  if (testUrl === undefined || testUrl.trim() === '') {
    throw new UnsafeTestDatabaseError(
      'TEST_DATABASE_URL is not set. Add it to backend/.env (see backend/.env.example).',
    );
  }

  const databaseName = databaseNameOf(testUrl, 'TEST_DATABASE_URL');
  if (!databaseName.endsWith(TEST_DATABASE_SUFFIX)) {
    throw new UnsafeTestDatabaseError(
      `test database "${databaseName}" does not end with "${TEST_DATABASE_SUFFIX}"`,
    );
  }

  if (developmentUrl !== undefined && developmentUrl.trim() !== '') {
    const developmentName = databaseNameOf(developmentUrl, 'DATABASE_URL');
    if (developmentName === databaseName) {
      throw new UnsafeTestDatabaseError(
        `test database "${databaseName}" is the same as the application database`,
      );
    }
  }

  return { url: testUrl, databaseName };
}

/**
 * Second check after connecting: the server must confirm the connected database is a test
 * database (protects against proxies or aliases that rewrite the database name).
 */
export function assertConnectedToTestDatabase(currentDatabase: string): void {
  if (!currentDatabase.endsWith(TEST_DATABASE_SUFFIX)) {
    throw new UnsafeTestDatabaseError(
      `connected database "${currentDatabase}" is not a test database`,
    );
  }
}
