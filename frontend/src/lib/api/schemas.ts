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
