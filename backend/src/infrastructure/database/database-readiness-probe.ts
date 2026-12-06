import type { ReadinessProbe } from '../../application/ports/readiness-probe.js';
import type { PrismaClient } from './prisma-client.js';

/** Readiness = the database answers a trivial query within the timeout. */
export class DatabaseReadinessProbe implements ReadinessProbe {
  readonly name = 'database';

  constructor(
    private readonly prisma: PrismaClient,
    private readonly timeoutMs = 2_000,
  ) {}

  async isReady(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, this.timeoutMs);
    });

    try {
      const query = this.prisma.$queryRaw`SELECT 1`.then(
        () => true,
        () => false,
      );
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
