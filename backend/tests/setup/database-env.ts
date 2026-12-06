import { inject } from 'vitest';

import { assertSafeTestDatabaseUrl } from '../support/test-database-guard.js';

/**
 * Runs in every integration test worker before the test file. Points the application
 * configuration at the test database verified by global-setup.ts (re-checked here).
 */
const testDatabaseUrl = assertSafeTestDatabaseUrl(inject('testDatabaseUrl')).url;

process.env.DATABASE_URL = testDatabaseUrl;
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
