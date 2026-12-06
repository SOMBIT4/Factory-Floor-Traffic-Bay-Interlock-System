import { Router } from 'express';

import type { ReadinessProbe } from '../../application/ports/readiness-probe.js';
import type { HealthResponse } from '../validators/common.schemas.js';

/**
 * GET /api/health: 200 when every dependency is reachable, 503 otherwise (API-001).
 * Also used by the Docker health check.
 */
export function healthRouter(probes: readonly ReadinessProbe[]): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const results = await Promise.all(
      probes.map(async (probe) => [probe.name, await probe.isReady()] as const),
    );
    const healthy = results.every(([, ready]) => ready);
    const body: HealthResponse = {
      status: healthy ? 'ok' : 'unavailable',
      checks: Object.fromEntries(results.map(([name, ready]) => [name, ready ? 'up' : 'down'])),
    };
    res
      .set('Cache-Control', 'no-store')
      .status(healthy ? 200 : 503)
      .json(body);
  });

  return router;
}
