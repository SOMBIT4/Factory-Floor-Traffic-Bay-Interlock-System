/**
 * Junction vocabulary and invariants shared by every layer.
 * Pure TypeScript: no framework, database or I/O dependencies (ARC-002).
 */

export const JUNCTION_ID_PATTERN = /^[A-Z0-9_-]{2,32}$/;

export const DIRECTIONS = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** Operating modes (ED-005). FAIL_SAFE is the posture inside DEGRADED. */
export const OPERATING_MODES = ['AUTOMATIC', 'MANUAL', 'EMERGENCY', 'DEGRADED'] as const;
export type OperatingMode = (typeof OPERATING_MODES)[number];

/** Commanded aspects (ED-002). Two conflicting greens cannot be expressed. */
export const SIGNAL_ASPECTS = [
  'ALL_RED',
  'NS_GREEN',
  'NS_YELLOW',
  'EW_GREEN',
  'EW_YELLOW',
] as const;
export type SignalAspect = (typeof SIGNAL_ASPECTS)[number];

/** What the controller last confirmed; UNKNOWN until a confirmation arrives (ED-006). */
export const OBSERVED_ASPECTS = ['UNKNOWN', ...SIGNAL_ASPECTS] as const;
export type ObservedAspect = (typeof OBSERVED_ASPECTS)[number];

export const CONTROLLER_STATUSES = ['UNKNOWN', 'ONLINE', 'OFFLINE'] as const;
export type ControllerStatus = (typeof CONTROLLER_STATUSES)[number];

export const SYNC_STATUSES = ['UNKNOWN', 'IN_SYNC', 'AWAITING_CONFIRMATION', 'DIVERGED'] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

export const SIGNAL_COLOURS = ['RED', 'YELLOW', 'GREEN', 'UNKNOWN'] as const;
export type SignalColour = (typeof SIGNAL_COLOURS)[number];

export type DirectionSignals = Readonly<Record<Direction, SignalColour>>;

/** Timing configuration of one junction, in milliseconds. */
export interface JunctionTiming {
  readonly yellowMs: number;
  readonly allRedMs: number;
  readonly minGreenMs: number;
  readonly maxGreenMs: number;
}

/**
 * Accepted ranges. Clearance minimums are the assessment's safety floor (ED-004): they may be
 * configured upwards, never downwards. Mirrored by CHECK constraints in the database.
 */
export const TIMING_LIMITS = {
  yellowMs: { min: 5_000, max: 30_000 },
  allRedMs: { min: 2_000, max: 30_000 },
  minGreenMs: { min: 5_000, max: 120_000 },
  maxGreenMs: { min: 5_000, max: 600_000 },
} as const satisfies Record<keyof JunctionTiming, { min: number; max: number }>;

/** Defaults: PDF clearance minimums, MIN_GREEN 10 s and MAX_GREEN 60 s (ED-012). */
export const DEFAULT_TIMING: JunctionTiming = {
  yellowMs: 5_000,
  allRedMs: 2_000,
  minGreenMs: 10_000,
  maxGreenMs: 60_000,
};

export interface TimingViolation {
  readonly field: keyof JunctionTiming;
  readonly message: string;
}

const TIMING_FIELDS = Object.keys(TIMING_LIMITS) as (keyof JunctionTiming)[];

/** Returns every rule the timing breaks; an empty list means the timing is acceptable. */
export function validateTiming(timing: JunctionTiming): TimingViolation[] {
  const violations: TimingViolation[] = [];

  for (const field of TIMING_FIELDS) {
    const value = timing[field];
    const { min, max } = TIMING_LIMITS[field];
    if (!Number.isInteger(value) || value < min || value > max) {
      violations.push({
        field,
        message: `must be an integer between ${String(min)} and ${String(max)}`,
      });
    }
  }

  if (timing.maxGreenMs < timing.minGreenMs) {
    violations.push({
      field: 'maxGreenMs',
      message: 'must be greater than or equal to minGreenMs',
    });
  }

  return violations;
}

/** Initial control state of a new junction (ED-006): fail-safe target, nothing confirmed yet. */
export interface InitialJunctionState {
  readonly mode: OperatingMode;
  readonly desiredAspect: SignalAspect;
  readonly actualAspect: ObservedAspect;
  readonly controllerStatus: ControllerStatus;
  readonly syncStatus: SyncStatus;
}

export const INITIAL_JUNCTION_STATE: InitialJunctionState = {
  mode: 'AUTOMATIC',
  desiredAspect: 'ALL_RED',
  actualAspect: 'UNKNOWN',
  controllerStatus: 'UNKNOWN',
  syncStatus: 'UNKNOWN',
};

/** Per-direction colours implied by an aspect. NORTH/SOUTH and EAST/WEST move together (ED-001). */
export function signalsForAspect(aspect: ObservedAspect): DirectionSignals {
  switch (aspect) {
    case 'UNKNOWN':
      return { NORTH: 'UNKNOWN', SOUTH: 'UNKNOWN', EAST: 'UNKNOWN', WEST: 'UNKNOWN' };
    case 'ALL_RED':
      return { NORTH: 'RED', SOUTH: 'RED', EAST: 'RED', WEST: 'RED' };
    case 'NS_GREEN':
      return { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' };
    case 'NS_YELLOW':
      return { NORTH: 'YELLOW', SOUTH: 'YELLOW', EAST: 'RED', WEST: 'RED' };
    case 'EW_GREEN':
      return { NORTH: 'RED', SOUTH: 'RED', EAST: 'GREEN', WEST: 'GREEN' };
    case 'EW_YELLOW':
      return { NORTH: 'RED', SOUTH: 'RED', EAST: 'YELLOW', WEST: 'YELLOW' };
  }
}
