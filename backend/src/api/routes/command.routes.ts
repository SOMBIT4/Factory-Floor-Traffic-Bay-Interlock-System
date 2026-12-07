import { Router } from 'express';

import type { JunctionControlService } from '../../application/control/junction-control-service.js';
import { HttpError, parseRequest } from '../http-errors.js';
import { requireJsonBody } from '../middleware/error-handling.js';
import { requestIdOf } from '../middleware/request-logging.js';
import {
  OperatorCommandRequestSchema,
  OperatorCommandResponseSchema,
  type OperatorCommandResponse,
} from '../validators/command.schemas.js';
import { isErrorCode } from '../validators/common.schemas.js';
import { JunctionIdParamsSchema } from '../validators/junction.schemas.js';

/**
 * POST /api/junctions/:junctionId/commands (MAN-001, API-006). Operators submit intents only
 * (SAF-004): a manual green for an axis or a return to automatic. Accepted commands answer 202;
 * policy rejections answer 409 with their code. Both are stored and replayed for a repeated
 * command_id.
 */
export function commandRouter(control: JunctionControlService): Router {
  const router = Router();

  router.post('/:junctionId/commands', requireJsonBody, async (req, res) => {
    const { junctionId } = parseRequest(JunctionIdParamsSchema, req.params, 'params');
    const body = parseRequest(OperatorCommandRequestSchema, req.body, 'body');

    const { result, duplicate } = await control.submitOperatorCommand({
      junctionId,
      commandId: body.command_id,
      type: body.type,
      operatorId: body.operator_id,
      direction: body.type === 'MANUAL_GREEN_REQUEST' ? body.direction : 'NORTH',
      durationSeconds: body.type === 'MANUAL_GREEN_REQUEST' ? body.duration_seconds : 0,
      reason: body.reason,
      requestId: requestIdOf(req),
    });

    if (result.status === 'REJECTED') {
      const code = String(result.code);
      if (!isErrorCode(code)) throw new Error(`Undocumented rejection code ${code}`);
      throw new HttpError(
        409,
        code,
        String(result.message) +
          (duplicate ? ' (replayed outcome of an earlier identical command)' : ''),
      );
    }

    const response: OperatorCommandResponse = OperatorCommandResponseSchema.parse({
      command_id: body.command_id,
      junction_id: junctionId,
      type: body.type,
      outcome: result.outcome,
      mode: result.mode,
      goal: result.goal,
      manual_expires_at: result.manual_expires_at,
      duplicate,
    });
    res.status(202).json(response);
  });

  return router;
}
