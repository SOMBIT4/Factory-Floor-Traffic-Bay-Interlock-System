import type { TestProject } from 'vitest/node';

import { migrateTestDatabase, verifyTestDatabase } from '../support/test-database.js';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

/**
 * Runs once before the integration project: verifies the target is the dedicated test
 * database (fails the whole run otherwise), then applies migrations with `migrate deploy`,
 * which never drops data. Test files receive the verified URL through `inject`.
 */
export default async function setup(project: TestProject): Promise<void> {
  const database = await verifyTestDatabase();
  const output = migrateTestDatabase(database);
  if (!output.includes(`"${database.databaseName}"`)) {
    throw new Error(`prisma migrate deploy did not report the test database:\n${output}`);
  }
  project.provide('testDatabaseUrl', database.url);
}
