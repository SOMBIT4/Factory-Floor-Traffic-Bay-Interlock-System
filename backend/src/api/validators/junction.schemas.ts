import { z } from 'zod';

import { GOAL_SOURCES } from '../../domain/control/junction-control-state.js';
import { GOAL_ASPECTS } from '../../domain/junction/aspects.js';

import {
  CONTROLLER_STATUSES,
  DEFAULT_TIMING,
  JUNCTION_ID_PATTERN,
  OBSERVED_ASPECTS,
  OPERATING_MODES,
  SIGNAL_ASPECTS,
  SIGNAL_COLOURS,
  SYNC_STATUSES,
  TIMING_LIMITS,
} from '../../domain/junction/junction.js';

/**
 * Single source of truth for request validation, response contracts and the OpenAPI
 * document (API-009). Wire format is snake_case; the domain uses camelCase.
 */

export const JunctionIdSchema = z
  .string()
  .regex(JUNCTION_ID_PATTERN, 'must be 2-32 characters of A-Z, 0-9, "_" or "-"')
  .meta({
    description: 'Readable, immutable junction code (ED-022)',
    example: 'JUNCTION_B',
  });

export const JunctionIdParamsSchema = z.object({ junctionId: JunctionIdSchema });

function timingField(limits: { min: number; max: number }, fallback: number, description: string) {
  return z
    .number()
    .int()
    .min(limits.min)
    .max(limits.max)
    .default(fallback)
    .meta({ description, example: fallback });
}

export const JunctionConfigInputSchema = z
  .strictObject({
    yellow_ms: timingField(
      TIMING_LIMITS.yellowMs,
      DEFAULT_TIMING.yellowMs,
      'Yellow clearance in ms; never below the 5000 ms safety minimum',
    ),
    all_red_ms: timingField(
      TIMING_LIMITS.allRedMs,
      DEFAULT_TIMING.allRedMs,
      'All-red clearance in ms; never below the 2000 ms safety minimum',
    ),
    min_green_ms: timingField(
      TIMING_LIMITS.minGreenMs,
      DEFAULT_TIMING.minGreenMs,
      'Minimum green before the scheduler may switch axes, in ms',
    ),
    max_green_ms: timingField(
      TIMING_LIMITS.maxGreenMs,
      DEFAULT_TIMING.maxGreenMs,
      'Maximum green while the other axis has demand, in ms; must be >= min_green_ms',
    ),
  })
  .superRefine((config, context) => {
    if (config.max_green_ms < config.min_green_ms) {
      context.addIssue({
        code: 'custom',
        path: ['max_green_ms'],
        message: 'must be greater than or equal to min_green_ms',
      });
    }
  })
  .meta({ id: 'JunctionConfigInput', description: 'Omitted fields use the defaults shown' });

export const CreateJunctionRequestSchema = z
  .strictObject({
    junction_id: JunctionIdSchema,
    name: z.string().trim().min(1).max(100).meta({ example: 'Junction B - Loading Bay' }),
    // prefault: an omitted config is parsed as {}, so every field receives its default.
    config: JunctionConfigInputSchema.prefault({}),
  })
  .meta({
    id: 'CreateJunctionRequest',
    example: {
      junction_id: 'JUNCTION_B',
      name: 'Junction B - Loading Bay',
      config: { yellow_ms: 5000, all_red_ms: 2000, min_green_ms: 10000, max_green_ms: 60000 },
    },
  });

export type CreateJunctionRequest = z.infer<typeof CreateJunctionRequestSchema>;

const IsoTimestamp = z.iso.datetime({ offset: true }).meta({ example: '2026-12-06T20:00:00.000Z' });

const DirectionSignalsSchema = z
  .object({
    NORTH: z.enum(SIGNAL_COLOURS),
    SOUTH: z.enum(SIGNAL_COLOURS),
    EAST: z.enum(SIGNAL_COLOURS),
    WEST: z.enum(SIGNAL_COLOURS),
  })
  .meta({ id: 'DirectionSignals', description: 'Per-direction colours derived from the aspect' });

const DirectionQueueSchema = z
  .object({
    count: z.number().int().min(0).meta({ description: 'Vehicles currently waiting' }),
    emergency_count: z.number().int().min(0),
    oldest_arrival_at: IsoTimestamp.nullable().meta({
      description: 'Server receive time of the longest-waiting vehicle (wait-time basis)',
    }),
  })
  .meta({ id: 'DirectionQueue' });

const AxisSchedulingSchema = z
  .object({
    count: z.number().int().min(0),
    emergency_count: z.number().int().min(0),
    score: z.number().int().min(0).meta({
      description: 'Sum over waiting vehicles of 10 + priority + min(wait_s, 300)',
    }),
    oldest_wait_s: z.number().int().min(0).nullable(),
    starved: z.boolean().meta({ description: 'Oldest vehicle has waited >= 45 s' }),
  })
  .meta({ id: 'AxisScheduling' });

const SchedulingSchema = z
  .object({
    NS: AxisSchedulingSchema,
    EW: AxisSchedulingSchema,
    green_elapsed_ms: z.number().int().min(0).nullable().meta({
      description: 'Time since the current green was confirmed (null when not green)',
    }),
  })
  .meta({ id: 'Scheduling', description: 'Scheduler inputs at server_time (ED-012)' });

const QueuesSchema = z
  .object({
    NORTH: DirectionQueueSchema,
    SOUTH: DirectionQueueSchema,
    EAST: DirectionQueueSchema,
    WEST: DirectionQueueSchema,
  })
  .meta({
    id: 'Queues',
    description: 'Derived from vehicle presence (COUNT of active vehicles); never negative',
  });

export const JunctionConfigSchema = z
  .object({
    yellow_ms: z.number().int(),
    all_red_ms: z.number().int(),
    min_green_ms: z.number().int(),
    max_green_ms: z.number().int(),
  })
  .meta({ id: 'JunctionConfig' });

export const JunctionSnapshotSchema = z
  .object({
    junction_id: JunctionIdSchema,
    name: z.string(),
    config: JunctionConfigSchema,
    mode: z.enum(OPERATING_MODES),
    desired: z
      .object({
        aspect: z.enum(SIGNAL_ASPECTS),
        signals: DirectionSignalsSchema,
        since: IsoTimestamp,
      })
      .meta({ description: 'What the backend has decided the signals should show' }),
    actual: z
      .object({
        aspect: z.enum(OBSERVED_ASPECTS),
        signals: DirectionSignalsSchema,
        since: IsoTimestamp.nullable(),
      })
      .meta({
        description:
          'What the controller last confirmed. UNKNOWN until the first confirmation; never assumed.',
      }),
    goal: z
      .object({
        aspect: z.enum(GOAL_ASPECTS),
        source: z.enum(GOAL_SOURCES),
        since: IsoTimestamp,
      })
      .meta({
        description: 'Where the junction is heading; every step is authorized by the safety kernel',
      }),
    pending_command: z
      .object({
        command_id: z.string(),
        target: z.enum(SIGNAL_ASPECTS),
        issued_at: IsoTimestamp,
        ack_deadline: IsoTimestamp,
      })
      .nullable()
      .meta({ description: 'Command awaiting controller confirmation (at most one)' }),
    emergency: z
      .object({
        active: z.boolean(),
        axis: z.enum(['NS', 'EW']).nullable().meta({
          description: 'Axis of the oldest waiting emergency vehicle (served first, ED-013)',
        }),
        count: z.number().int().min(0),
      })
      .meta({ id: 'EmergencyState' }),
    manual_override: z
      .object({
        axis: z.enum(['NS', 'EW']),
        expires_at: IsoTimestamp,
        command_id: z.string(),
        operator_id: z.string(),
        suspended: z.boolean().meta({ description: 'true while an emergency has priority' }),
      })
      .nullable()
      .meta({ id: 'ManualOverride' }),
    controller_status: z.enum(CONTROLLER_STATUSES),
    sync_status: z.enum(SYNC_STATUSES),
    queues: QueuesSchema,
    scheduling: SchedulingSchema,
    fault_reason: z.string().nullable(),
    revision: z.number().int().min(0),
    created_at: IsoTimestamp,
    updated_at: IsoTimestamp,
    server_time: IsoTimestamp,
  })
  .meta({ id: 'JunctionSnapshot' });

export type JunctionSnapshot = z.infer<typeof JunctionSnapshotSchema>;

export const JunctionSummarySchema = z
  .object({
    junction_id: JunctionIdSchema,
    name: z.string(),
    mode: z.enum(OPERATING_MODES),
    desired_aspect: z.enum(SIGNAL_ASPECTS),
    actual_aspect: z.enum(OBSERVED_ASPECTS),
    controller_status: z.enum(CONTROLLER_STATUSES),
    sync_status: z.enum(SYNC_STATUSES),
    queued_vehicles: z.number().int().min(0).meta({ description: 'Total across all directions' }),
    updated_at: IsoTimestamp,
  })
  .meta({ id: 'JunctionSummary' });

export type JunctionSummary = z.infer<typeof JunctionSummarySchema>;

export const JunctionListResponseSchema = z
  .object({ junctions: z.array(JunctionSummarySchema) })
  .meta({ id: 'JunctionListResponse' });

export type JunctionListResponse = z.infer<typeof JunctionListResponseSchema>;
