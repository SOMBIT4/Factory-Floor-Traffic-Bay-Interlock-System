import { Router } from 'express';

import type { IngestTelemetryEvent } from '../../application/use-cases/ingest-telemetry-event.js';
import { HttpError, parseRequest } from '../http-errors.js';
import { requireJsonBody } from '../middleware/error-handling.js';
import { requestIdOf } from '../middleware/request-logging.js';
import {
  TelemetryEventRequestSchema,
  type TelemetryEventResponse,
} from '../validators/telemetry.schemas.js';

/**
 * POST /api/telemetry/events (TEL-001, API-005). Every accepted event answers 200 with its
 * outcome; a repeated event_id replays the stored outcome (`duplicate: true`), including a
 * stored VEHICLE_STATE_CONFLICT, which is always answered with 409.
 */
export function telemetryRouter(ingest: IngestTelemetryEvent): Router {
  const router = Router();

  router.post('/events', requireJsonBody, async (req, res) => {
    const body = parseRequest(TelemetryEventRequestSchema, req.body, 'body');
    const { event, duplicate } = await ingest.execute({
      eventId: body.event_id,
      junctionId: body.junction_id,
      vehicleId: body.vehicle_id,
      eventType: body.event_type,
      vehicleType: body.vehicle_type,
      direction: body.direction,
      sequenceNo: body.sequence_no,
      timestamp: new Date(body.timestamp),
      requestId: requestIdOf(req),
    });

    if (event.outcome === 'VEHICLE_STATE_CONFLICT') {
      const details = event.outcomeDetails;
      throw new HttpError(
        409,
        'VEHICLE_STATE_CONFLICT',
        `Vehicle ${event.vehicleId} is already active on ${String(details.active_direction)} ` +
          `as ${String(details.active_vehicle_type)}; clear it before it can arrive elsewhere` +
          (duplicate ? ' (replayed outcome of an earlier identical event)' : ''),
      );
    }

    const response: TelemetryEventResponse = {
      event_id: event.eventId,
      junction_id: event.junctionId,
      vehicle_id: event.vehicleId,
      event_type: event.eventType,
      outcome: event.outcome,
      duplicate,
      received_at: event.receivedAt.toISOString(),
    };
    res.status(200).json(response);
  });

  return router;
}
