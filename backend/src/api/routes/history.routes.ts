import { Router } from 'express';

import type { GetJunctionHistory } from '../../application/use-cases/get-junction-history.js';
import { parseRequest } from '../http-errors.js';
import { HistoryQuerySchema, type HistoryResponse } from '../validators/history.schemas.js';
import { JunctionIdParamsSchema } from '../validators/junction.schemas.js';

/** GET /api/junctions/:junctionId/history (AUD-001, AUD-002, AUD-005, API-008). */
export function historyRouter(history: GetJunctionHistory): Router {
  const router = Router();

  router.get('/:junctionId/history', async (req, res) => {
    const { junctionId } = parseRequest(JunctionIdParamsSchema, req.params, 'params');
    const query = parseRequest(HistoryQuerySchema, req.query, 'query');

    const page = await history.execute({
      junctionId,
      limit: query.limit,
      beforeId: query.cursor === undefined ? undefined : BigInt(query.cursor),
      eventTypes: query.event_type,
      direction: query.direction,
      mode: query.mode,
      from: query.from === undefined ? undefined : new Date(query.from),
      to: query.to === undefined ? undefined : new Date(query.to),
    });

    const body: HistoryResponse = {
      junction_id: junctionId,
      entries: page.entries.map((entry) => ({
        id: entry.id.toString(),
        event_type: entry.eventType,
        actor: entry.actor,
        direction: entry.direction,
        mode: entry.mode,
        details: entry.details,
        request_id: entry.requestId,
        occurred_at: entry.occurredAt.toISOString(),
      })),
      next_cursor: page.nextBeforeId === null ? null : page.nextBeforeId.toString(),
    };
    res.json(body);
  });

  return router;
}
