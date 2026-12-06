import { existsSync } from 'node:fs';

import { defineConfig } from 'prisma/config';

// Prisma 7 no longer loads .env files. Load backend/.env for host-side commands;
// in containers DATABASE_URL comes from the Compose environment instead.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  // Only migrate/seed need a URL; `prisma generate` (e.g. during the Docker build) does not.
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
