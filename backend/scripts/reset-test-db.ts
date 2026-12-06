/**
 * DESTRUCTIVE, test database only: drops every table in the test database and re-applies all
 * migrations. Usage: npm run test:db:reset
 *
 * Normal test runs never need this (tests use unique ids and never delete data). It exists
 * for when the test database must be rebuilt, e.g. after editing an unreleased migration.
 * Both guard checks run first: the URL must name a *_test database different from
 * DATABASE_URL, and the connected server must confirm current_database() ends with _test.
 */
import pg from 'pg';

import { assertConnectedToTestDatabase } from '../tests/support/test-database-guard.js';
import { migrateTestDatabase, verifyTestDatabase } from '../tests/support/test-database.js';

const database = await verifyTestDatabase();

const client = new pg.Client({ connectionString: database.url });
await client.connect();
try {
  const result = await client.query<{ name: string }>('SELECT current_database() AS name');
  assertConnectedToTestDatabase(result.rows[0]?.name ?? '');

  // DROP SCHEMA does not fire the audit TRUNCATE/DELETE triggers; it removes the tables whole.
  await client.query('DROP SCHEMA public CASCADE');
  await client.query('CREATE SCHEMA public');
  console.info(`Test database "${database.databaseName}" emptied.`);
} finally {
  await client.end();
}

console.info(migrateTestDatabase(database));
