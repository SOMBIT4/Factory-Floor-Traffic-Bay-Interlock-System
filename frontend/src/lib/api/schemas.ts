import { z } from 'zod';

/**
 * Response and request contracts of the backend API, mirrored from `docs/api/openapi.json`
 * (generated from the backend's Zod schemas). Responses are parsed, not trusted: a contract
 * change surfaces as a clear error instead of a silently broken screen.
 * `tests/contract.test.ts` checks these lists against the exported OpenAPI document.
 */

export const OPERATING_MODES = ['AUTOMATIC', 'MANUAL', 'EMERGENCY', 'DEGRADED'] as const;
export const SIGNAL_ASPECTS = [
  'ALL_RED',
  'NS_GREEN',
  'NS_YELLOW',
  'EW_GREEN',
  'EW_YELLOW',
] as const;
export const OBSERVED_ASPECTS = ['UNKNOWN', ...SIGNAL_ASPECTS] as const;
export const CONTROLLER_STATUSES = ['UNKNOWN', 'ONLINE', 'OFFLINE'] as const;
export const SYNC_STATUSES = ['UNKNOWN', 'IN_SYNC', 'AWAITING_CONFIRMATION', 'DIVERGED'] as const;

export type OperatingMode = (typeof OPERATING_MODES)[number];
export type ObservedAspect = (typeof OBSERVED_ASPECTS)[number];
export type ControllerStatus = (typeof CONTROLLER_STATUSES)[number];
export type SyncStatus = (typeof SYNC_STATUSES)[number];

/** Same rule as the backend (ED-022). */
export const JUNCTION_ID_PATTERN = /^[A-Z0-9_-]{2,32}$/;

/** Backend timing limits in milliseconds (yellow >= 5 s and all-red >= 2 s are safety minimums). */
export const TIMING_LIMITS_MS = {
  yellow_ms: { min: 5_000, max: 30_000, default: 5_000 },
  all_red_ms: { min: 2_000, max: 30_000, default: 2_000 },
  min_green_ms: { min: 5_000, max: 120_000, default: 10_000 },
  max_green_ms: { min: 5_000, max: 600_000, default: 60_000 },
} as const;
export type TimingField = keyof typeof TIMING_LIMITS_MS;

const IsoTimestamp = z.iso.datetime({ offset: true });

export const JunctionSummarySchema = z.object({
  junction_id: z.string(),
  name: z.string(),
  mode: z.enum(OPERATING_MODES),
  desired_aspect: z.enum(SIGNAL_ASPECTS),
  actual_aspect: z.enum(OBSERVED_ASPECTS),
  controller_status: z.enum(CONTROLLER_STATUSES),
  sync_status: z.enum(SYNC_STATUSES),
  queued_vehicles: z.number().int().min(0),
  updated_at: IsoTimestamp,
});
export type JunctionSummary = z.infer<typeof JunctionSummarySchema>;

export const JunctionListResponseSchema = z.object({
  junctions: z.array(JunctionSummarySchema),
});

/** 200 when the database is up, 503 (same shape) when it is not. */
export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'unavailable']),
  checks: z.record(z.string(), z.enum(['up', 'down'])),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * The backend's error envelope. `code` is kept as a string so that a code added later is still
 * displayed (with its message) rather than rejected.
 */
export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z
      .array(
        z.object({
          location: z.string(),
          path: z.string(),
          message: z.string(),
        }),
      )
      .optional(),
    request_id: z.string().optional(),
  }),
});
export type ErrorDetail = NonNullable<
  z.infer<typeof ErrorEnvelopeSchema>['error']['details']
>[number];

export interface CreateJunctionRequest {
  junction_id: string;
  name: string;
  config: Record<TimingField, number>;
}

/** 201 returns the full snapshot; the console only needs the id to switch to it. */
export const CreatedJunctionSchema = z.object({ junction_id: z.string() });

/* ---------------------------------------------------------------------------------------------
 * Junction snapshot (GET /api/junctions/:id): the live read model of one junction.
 * ------------------------------------------------------------------------------------------- */

export const DIRECTIONS = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const SIGNAL_COLOURS = ['RED', 'YELLOW', 'GREEN', 'UNKNOWN'] as const;
export type SignalColour = (typeof SIGNAL_COLOURS)[number];
export const GOAL_ASPECTS = ['ALL_RED', 'NS_GREEN', 'EW_GREEN'] as const;
export const GOAL_SOURCES = [
  'INITIALIZATION',
  'SCHEDULER',
  'EMERGENCY',
  'MANUAL',
  'RECOVERY',
  'FAIL_SAFE',
] as const;
export type GoalSource = (typeof GOAL_SOURCES)[number];
export const AXES = ['NS', 'EW'] as const;
export type Axis = (typeof AXES)[number];

const DirectionSignalsSchema = z.object({
  NORTH: z.enum(SIGNAL_COLOURS),
  SOUTH: z.enum(SIGNAL_COLOURS),
  EAST: z.enum(SIGNAL_COLOURS),
  WEST: z.enum(SIGNAL_COLOURS),
});
export type DirectionSignals = z.infer<typeof DirectionSignalsSchema>;

const DirectionQueueSchema = z.object({
  count: z.number().int().min(0),
  emergency_count: z.number().int().min(0),
  oldest_arrival_at: IsoTimestamp.nullable(),
});

const AxisSchedulingSchema = z.object({
  count: z.number().int().min(0),
  emergency_count: z.number().int().min(0),
  score: z.number().int().min(0),
  oldest_wait_s: z.number().int().min(0).nullable(),
  starved: z.boolean(),
});
export type AxisScheduling = z.infer<typeof AxisSchedulingSchema>;

export const JunctionSnapshotSchema = z.object({
  junction_id: z.string(),
  name: z.string(),
  config: z.object({
    yellow_ms: z.number().int(),
    all_red_ms: z.number().int(),
    min_green_ms: z.number().int(),
    max_green_ms: z.number().int(),
  }),
  mode: z.enum(OPERATING_MODES),
  desired: z.object({
    aspect: z.enum(SIGNAL_ASPECTS),
    signals: DirectionSignalsSchema,
    since: IsoTimestamp,
  }),
  actual: z.object({
    aspect: z.enum(OBSERVED_ASPECTS),
    signals: DirectionSignalsSchema,
    since: IsoTimestamp.nullable(),
  }),
  goal: z.object({
    aspect: z.enum(GOAL_ASPECTS),
    source: z.enum(GOAL_SOURCES),
    since: IsoTimestamp,
  }),
  pending_command: z
    .object({
      command_id: z.string(),
      target: z.enum(SIGNAL_ASPECTS),
      issued_at: IsoTimestamp,
      ack_deadline: IsoTimestamp,
    })
    .nullable(),
  emergency: z.object({
    active: z.boolean(),
    axis: z.enum(AXES).nullable(),
    count: z.number().int().min(0),
  }),
  manual_override: z
    .object({
      axis: z.enum(AXES),
      expires_at: IsoTimestamp,
      command_id: z.string(),
      operator_id: z.string(),
      suspended: z.boolean(),
    })
    .nullable(),
  controller_status: z.enum(CONTROLLER_STATUSES),
  sync_status: z.enum(SYNC_STATUSES),
  queues: z.object({
    NORTH: DirectionQueueSchema,
    SOUTH: DirectionQueueSchema,
    EAST: DirectionQueueSchema,
    WEST: DirectionQueueSchema,
  }),
  scheduling: z.object({
    NS: AxisSchedulingSchema,
    EW: AxisSchedulingSchema,
    green_elapsed_ms: z.number().int().min(0).nullable(),
  }),
  /** e.g. ACK_TIMEOUT, CONTROLLER_NACK, CONTROLLER_OFFLINE, REPORT_MISMATCH (string: open set). */
  fault_reason: z.string().nullable(),
  revision: z.number().int().min(0),
  created_at: IsoTimestamp,
  updated_at: IsoTimestamp,
  server_time: IsoTimestamp,
});
export type JunctionSnapshot = z.infer<typeof JunctionSnapshotSchema>;

/* ---------------------------------------------------------------------------------------------
 * Write side: telemetry, operator commands, controller feedback, simulated controller.
 * ------------------------------------------------------------------------------------------- */

export const VEHICLE_TYPES = ['EMERGENCY', 'TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];
export const TELEMETRY_EVENT_TYPES = ['VEHICLE_ARRIVED', 'VEHICLE_CLEARED'] as const;
export type TelemetryEventType = (typeof TELEMETRY_EVENT_TYPES)[number];

export interface TelemetryEventRequest {
  event_id: string;
  event_type: TelemetryEventType;
  junction_id: string;
  vehicle_id: string;
  vehicle_type: VehicleType;
  direction: Direction;
  sequence_no: number;
  timestamp: string;
}

export const TelemetryEventResponseSchema = z.object({
  event_id: z.string(),
  junction_id: z.string(),
  vehicle_id: z.string(),
  event_type: z.enum(TELEMETRY_EVENT_TYPES),
  outcome: z.enum([
    'ARRIVAL_RECORDED',
    'CLEARANCE_RECORDED',
    'CLEARED_WITHOUT_ARRIVAL',
    'ALREADY_ACTIVE',
    'ALREADY_CLEARED',
    'IGNORED_STALE',
    'VEHICLE_STATE_CONFLICT',
  ]),
  duplicate: z.boolean(),
  received_at: IsoTimestamp,
});
export type TelemetryEventResponse = z.infer<typeof TelemetryEventResponseSchema>;

export type OperatorCommandRequest =
  | {
      command_id: string;
      type: 'MANUAL_GREEN_REQUEST';
      direction: Direction;
      duration_seconds: number;
      operator_id: string;
    }
  | { command_id: string; type: 'RETURN_TO_AUTOMATIC'; operator_id: string; reason?: string };

export const OperatorCommandResponseSchema = z.object({
  command_id: z.string(),
  junction_id: z.string(),
  type: z.enum(['MANUAL_GREEN_REQUEST', 'RETURN_TO_AUTOMATIC']),
  outcome: z.enum(['APPLIED', 'REFRESHED', 'NO_CHANGE', 'FAULT_RESET', 'OVERRIDE_CANCELLED']),
  mode: z.enum(OPERATING_MODES),
  goal: z.enum(GOAL_ASPECTS),
  manual_expires_at: IsoTimestamp.nullable(),
  duplicate: z.boolean(),
});
export type OperatorCommandResponse = z.infer<typeof OperatorCommandResponseSchema>;

export interface ControllerAckRequest {
  junction_id: string;
  command_id?: string;
  status: 'ACK' | 'NACK' | 'OFFLINE' | 'ONLINE';
  reason?: string;
}

export const ControllerAckResponseSchema = z.object({
  junction_id: z.string(),
  command_id: z.string().nullable(),
  status: z.enum(['ACK', 'NACK', 'OFFLINE', 'ONLINE']),
  result: z.enum(['APPLIED', 'DUPLICATE', 'IGNORED_LATE', 'IGNORED_STALE', 'SCHEDULED']),
  apply_at: IsoTimestamp.optional(),
});
export type ControllerAckResponse = z.infer<typeof ControllerAckResponseSchema>;

export const SIMULATOR_MODES = ['AUTO_ACK', 'MANUAL_ACK'] as const;
export const SIMULATOR_RESPONSES = ['ACK', 'NACK', 'NO_RESPONSE', 'MISREPORT'] as const;
export type SimulatorResponse = (typeof SIMULATOR_RESPONSES)[number];

export const SimulatorStateSchema = z.object({
  junction_id: z.string(),
  mode: z.enum(SIMULATOR_MODES),
  latency_ms: z.number().int(),
  online: z.boolean(),
  next_response: z.enum(SIMULATOR_RESPONSES).nullable(),
  displayed_aspect: z.enum(SIGNAL_ASPECTS).nullable(),
  recent_commands: z.array(
    z.object({
      command_id: z.string(),
      target: z.enum(SIGNAL_ASPECTS),
      received_at: IsoTimestamp,
      response: z.string(),
    }),
  ),
});
export type SimulatorState = z.infer<typeof SimulatorStateSchema>;

export interface SimulatorUpdate {
  mode?: (typeof SIMULATOR_MODES)[number];
  latency_ms?: number;
  online?: boolean;
  next_response?: SimulatorResponse | null;
}

/* ---------------------------------------------------------------------------------------------
 * Audit history (GET /api/junctions/:id/history): newest first, keyset pagination.
 * ------------------------------------------------------------------------------------------- */

export const HistoryEntrySchema = z.object({
  id: z.string(),
  /** Open set: a type added to the backend later is still shown (with its raw name). */
  event_type: z.string(),
  actor: z.string(),
  direction: z.enum(DIRECTIONS).nullable(),
  mode: z.enum(OPERATING_MODES).nullable(),
  details: z.record(z.string(), z.unknown()),
  request_id: z.string().nullable(),
  occurred_at: IsoTimestamp,
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

export const HistoryResponseSchema = z.object({
  junction_id: z.string(),
  entries: z.array(HistoryEntrySchema),
  next_cursor: z.string().nullable(),
});
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;

/** Server-side filters (all optional). Times are ISO instants: from inclusive, to exclusive. */
export interface HistoryFilters {
  event_type?: string;
  direction?: Direction;
  mode?: OperatingMode;
  from?: string;
  to?: string;
}
