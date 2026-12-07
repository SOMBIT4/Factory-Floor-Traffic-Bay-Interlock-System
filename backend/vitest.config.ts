import { defineConfig } from 'vitest/config';

/**
 * Two projects:
 * - unit: pure tests (domain, application with fakes, config, architecture). No database.
 * - integration: real PostgreSQL. Global setup verifies the dedicated *_test database and
 *   applies migrations before any test file runs; it aborts the run otherwise.
 */
export default defineConfig({
  test: {
    environment: 'node',
    restoreMocks: true,
    // \`npm run test:coverage\`: measured over both projects; the run fails below the thresholds.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/generated/**', // Prisma client, generated
        'src/server.ts', // process entry point: exercised by the Docker and crash drills
      ],
      reporter: ['text-summary', 'text', 'html'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: 85,
        // The domain holds every safety rule.
        'src/domain/**/*.ts': { lines: 95 },
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: [
            'tests/unit/**/*.test.ts',
            'tests/property/**/*.test.ts',
            'tests/architecture/**/*.test.ts',
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts', 'tests/concurrency/**/*.test.ts'],
          globalSetup: ['tests/setup/global-setup.ts'],
          setupFiles: ['tests/setup/database-env.ts'],
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
