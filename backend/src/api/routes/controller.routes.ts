import { Router } from 'express';

import type { JunctionControlService } from '../../application/control/junction-control-service.js';
import { JunctionNotFoundError } from '../../application/errors.js';
import type {
  ControllerSimulator,
  SimulatorView,
} from '../../application/ports/controller-simulator.js';
import { parseRequest } from '../http-errors.js';
import { requireJsonBody } from '../middleware/error-handling.js';
import { requestIdOf } from '../middleware/request-logging.js';
import {
  ControllerAckRequestSchema,
  SimulatorParamsSchema,
  SimulatorUpdateSchema,
  type ControllerAckResponse,
  type SimulatorState,
} from '../validators/controller.schemas.js';

export interface ControllerRouteDependencies {
  readonly control: JunctionControlService;
  readonly simulator: ControllerSimulator;
  readonly junctionExists: (junctionId: string) => Promise<boolean>;
}

function toSimulatorState(junctionId: string, view: SimulatorView): SimulatorState {
  return {
    junction_id: junctionId,
    mode: view.settings.mode,
    latency_ms: view.settings.latencyMs,
    online: view.settings.online,
    next_response: view.settings.nextResponse,
    displayed_aspect: view.displayedAspect,
    recent_commands: view.recentCommands.map((command) => ({
      command_id: command.commandId,
      target: command.target,
      received_at: command.receivedAt.toISOString(),
      response: command.response,
    })),
  };
}

/** Controller feedback (CTL-001, API-007) and simulator controls (CTL-010). */
export function controllerRouter(deps: ControllerRouteDependencies): Router {
  const router = Router();

  router.post('/ack', requireJsonBody, async (req, res) => {
    const body = parseRequest(ControllerAckRequestSchema, req.body, 'body');
    const outcome = await deps.control.handleFeedback(
      {
        junctionId: body.junction_id,
        status: body.status,
        commandId: body.command_id,
        reportedSignals: body.reported_signals,
        reason: body.reason,
        delayMs: body.delay_ms,
      },
      { actor: 'controller', requestId: requestIdOf(req) },
    );
    const response: ControllerAckResponse = {
      junction_id: body.junction_id,
      command_id: body.command_id ?? null,
      status: body.status,
      result: outcome.result,
      ...(outcome.result === 'SCHEDULED' ? { apply_at: outcome.applyAt.toISOString() } : {}),
    };
    res.status(outcome.result === 'SCHEDULED' ? 202 : 200).json(response);
  });

  router.get('/simulator/:junctionId', async (req, res) => {
    const { junctionId } = parseRequest(SimulatorParamsSchema, req.params, 'params');
    if (!(await deps.junctionExists(junctionId))) throw new JunctionNotFoundError(junctionId);
    res.json(toSimulatorState(junctionId, deps.simulator.view(junctionId)));
  });

  router.put('/simulator/:junctionId', requireJsonBody, async (req, res) => {
    const { junctionId } = parseRequest(SimulatorParamsSchema, req.params, 'params');
    const body = parseRequest(SimulatorUpdateSchema, req.body, 'body');
    if (!(await deps.junctionExists(junctionId))) throw new JunctionNotFoundError(junctionId);
    const view = await deps.simulator.configure(junctionId, {
      ...(body.mode === undefined ? {} : { mode: body.mode }),
      ...(body.latency_ms === undefined ? {} : { latencyMs: body.latency_ms }),
      ...(body.online === undefined ? {} : { online: body.online }),
      ...(body.next_response === undefined ? {} : { nextResponse: body.next_response }),
    });
    res.json(toSimulatorState(junctionId, view));
  });

  return router;
}
