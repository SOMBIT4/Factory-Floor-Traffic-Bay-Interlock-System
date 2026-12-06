import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../../generated/prisma/client.js';

export type { PrismaClient };

export interface DatabaseOptions {
  readonly connectionString: string;
  /** Upper bound on pooled connections (explicit, never the driver default). */
  readonly poolMax: number;
}

/**
 * Prisma 7 client on the node-postgres driver adapter. The pool is owned by the adapter and
 * closed by `$disconnect()`, which the server calls during graceful shutdown.
 */
export function createPrismaClient(options: DatabaseOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.poolMax,
    // Fail fast when the database is unreachable instead of queueing requests indefinitely.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    application_name: 'factory-traffic-backend',
  });
  return new PrismaClient({ adapter });
}
