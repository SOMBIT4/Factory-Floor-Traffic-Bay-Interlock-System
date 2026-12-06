import { Router } from 'express';

import type { Clock } from '../../application/ports/clock.js';
import type { CreateJunction } from '../../application/use-cases/create-junction.js';
import type { GetJunction } from '../../application/use-cases/get-junction.js';
import type { ListJunctions } from '../../application/use-cases/list-junctions.js';
import { parseRequest } from '../http-errors.js';
import { requireJsonBody } from '../middleware/error-handling.js';
import { requestIdOf } from '../middleware/request-logging.js';
import { toJunctionSnapshot, toJunctionSummary } from '../serializers/junction.serializer.js';
import {
  CreateJunctionRequestSchema,
  JunctionIdParamsSchema,
  type JunctionListResponse,
} from '../validators/junction.schemas.js';

export interface JunctionUseCases {
  readonly createJunction: CreateJunction;
  readonly getJunction: GetJunction;
  readonly listJunctions: ListJunctions;
  /** Starts signal control for a newly created junction (issues its first ALL_RED command). */
  readonly startJunction: (junctionId: string) => Promise<void>;
  /** Server time for snapshots: the same clock the scheduler and state machine use. */
  readonly clock: Clock;
}

/** Audit actor for API calls. There is no authentication in this assessment (ED-021). */
const API_ACTOR = 'api';

export function junctionRouter(useCases: JunctionUseCases): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const junctions = await useCases.listJunctions.execute();
    const body: JunctionListResponse = { junctions: junctions.map(toJunctionSummary) };
    res.json(body);
  });

  router.post('/', requireJsonBody, async (req, res) => {
    const body = parseRequest(CreateJunctionRequestSchema, req.body, 'body');
    const created = await useCases.createJunction.execute(
      {
        id: body.junction_id,
        name: body.name,
        timing: {
          yellowMs: body.config.yellow_ms,
          allRedMs: body.config.all_red_ms,
          minGreenMs: body.config.min_green_ms,
          maxGreenMs: body.config.max_green_ms,
        },
      },
      { actor: API_ACTOR, requestId: requestIdOf(req) },
    );
    await useCases.startJunction(created.id);
    const junction = await useCases.getJunction.execute(created.id);
    res
      .status(201)
      .location(`/api/junctions/${encodeURIComponent(junction.id)}`)
      .json(toJunctionSnapshot(junction, useCases.clock.now()));
  });

  router.get('/:junctionId', async (req, res) => {
    const { junctionId } = parseRequest(JunctionIdParamsSchema, req.params, 'params');
    const junction = await useCases.getJunction.execute(junctionId);
    res.json(toJunctionSnapshot(junction, useCases.clock.now()));
  });

  return router;
}
