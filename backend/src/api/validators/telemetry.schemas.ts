import { z } from 'zod';

import { DIRECTIONS } from '../../domain/junction/junction.js';
import {
  TELEMETRY_EVENT_ID_PATTERN,
  TELEMETRY_EVENT_TYPES,
  VEHICLE_ID_PATTERN,
  VEHICLE_TYPES,
} from '../../domain/telemetry/telemetry.js';
import { PRESENCE_OUTCOMES } from '../../domain/telemetry/vehicle-presence.js';
import { JunctionIdSchema } from './junction.schemas.js';

export const TelemetryEventRequestSchema = z
  .strictObject({
    event_id: z
      .string()
      .regex(TELEMETRY_EVENT_ID_PATTERN, 'must be 1-128 characters of A-Z a-z 0-9 . _ : -')
      .meta({ description: 'Unique id of this event; resending it is idempotent' }),
    event_type: z.enum(TELEMETRY_EVENT_TYPES),
    junction_id: JunctionIdSchema,
    vehicle_id: z
      .string()
      .regex(VEHICLE_ID_PATTERN, 'must be 1-64 characters of A-Z a-z 0-9 . _ : -')
      .meta({ example: 'FORKLIFT-07' }),
    vehicle_type: z.enum(VEHICLE_TYPES).meta({
      description:
        'Priority: EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE (AGV is not accepted)',
    }),
    direction: z.enum(DIRECTIONS).meta({ description: 'Approach the vehicle is queued on' }),
    sequence_no: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).meta({
      description:
        'Per-vehicle, per-junction counter; an event not higher than the last seen is stale',
      example: 1,
    }),
    timestamp: z.iso.datetime({ offset: true }).meta({
      description: 'Device time (audit only). Rejected if more than 60 s in the future.',
      example: '2026-12-06T20:00:00.000Z',
    }),
  })
  .meta({
    id: 'TelemetryEventRequest',
    example: {
      event_id: 'evt-0001',
      event_type: 'VEHICLE_ARRIVED',
      junction_id: 'JUNCTION_A',
      vehicle_id: 'FORKLIFT-07',
      vehicle_type: 'FORKLIFT',
      direction: 'NORTH',
      sequence_no: 1,
      timestamp: '2026-12-06T20:00:00.000Z',
    },
  });

export type TelemetryEventRequest = z.infer<typeof TelemetryEventRequestSchema>;

export const TelemetryEventResponseSchema = z
  .object({
    event_id: z.string(),
    junction_id: z.string(),
    vehicle_id: z.string(),
    event_type: z.enum(TELEMETRY_EVENT_TYPES),
    outcome: z.enum(PRESENCE_OUTCOMES).meta({
      description:
        'ARRIVAL_RECORDED / CLEARANCE_RECORDED / CLEARED_WITHOUT_ARRIVAL change the queue; ' +
        'ALREADY_ACTIVE / ALREADY_CLEARED / IGNORED_STALE do not',
    }),
    duplicate: z.boolean().meta({
      description:
        'true when this event_id was already processed; the original outcome is returned',
    }),
    received_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'TelemetryEventResponse' });

export type TelemetryEventResponse = z.infer<typeof TelemetryEventResponseSchema>;
