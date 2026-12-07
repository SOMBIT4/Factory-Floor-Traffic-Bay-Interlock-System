import { activeAxisOf, type Axis, type GoalAspect } from '../junction/aspects.js';
import {
  INITIAL_JUNCTION_STATE,
  type ControllerStatus,
  type JunctionTiming,
  type ObservedAspect,
  type OperatingMode,
  type SignalAspect,
  type SyncStatus,
} from '../junction/junction.js';

/** Milliseconds since the Unix epoch. The domain never reads the clock itself. */
export type Instant = number;

/** Who asked for the current goal (recorded in audit details). */
export const GOAL_SOURCES = [
  'INITIALIZATION',
  'SCHEDULER',
  'EMERGENCY',
  'MANUAL',
  'RECOVERY',
  'FAIL_SAFE',
] as const;
export type GoalSource = (typeof GOAL_SOURCES)[number];

export interface Goal {
  readonly aspect: GoalAspect;
  readonly source: GoalSource;
  readonly since: Instant;
}

/** A command sent to the controller and not yet confirmed. At most one exists (ED-003). */
export interface PendingCommand {
  readonly commandId: string;
  /** Confirmed aspect the command was issued from (UNKNOWN during fail-safe descent). */
  readonly from: ObservedAspect;
  readonly target: SignalAspect;
  readonly issuedAt: Instant;
  readonly ackDeadline: Instant;
}

/** An operator's manual green (ED-014). Its expiry keeps running during an emergency (ED-013). */
export interface ManualOverride {
  readonly axis: Axis;
  readonly expiresAt: Instant;
  readonly commandId: string;
  readonly operatorId: string;
}

export interface ControlPolicy {
  /** A command not confirmed within this time is a fault (ED-015). */
  readonly ackTimeoutMs: number;
}

export const DEFAULT_CONTROL_POLICY: ControlPolicy = { ackTimeoutMs: 3_000 };

/**
 * Complete control state of one junction. Desired and actual are kept apart (SAF-005):
 * - `goal`: where the junction is heading (set by scheduler, emergency, manual, fail-safe);
 * - `desiredAspect`: the last single step the backend commanded;
 * - `actualAspect`: the last step the controller confirmed (UNKNOWN when not known).
 */
export interface JunctionControlState {
  readonly junctionId: string;
  readonly timing: JunctionTiming;
  readonly mode: OperatingMode;
  readonly goal: Goal;
  readonly desiredAspect: SignalAspect;
  readonly desiredSince: Instant;
  readonly actualAspect: ObservedAspect;
  /** When the controller confirmed `actualAspect` (server receipt time of the ACK, ED-004). */
  readonly actualSince: Instant | null;
  /**
   * While `actualAspect` is UNKNOWN: every aspect the signals might be showing (the last
   * confirmed aspect and any unconfirmed command target). Empty when nothing was ever
   * commanded, or when the actual state is known.
   */
  readonly possibleAspects: readonly SignalAspect[];
  readonly controllerStatus: ControllerStatus;
  readonly pendingCommand: PendingCommand | null;
  readonly faultReason: string | null;
  /** Axis of the oldest waiting emergency vehicle (FIFO, ED-013), or null. */
  readonly emergencyAxis: Axis | null;
  /** Active (or, during EMERGENCY, suspended) manual override, or null. */
  readonly manualOverride: ManualOverride | null;
  /** Incremented on every state change (optimistic concurrency, ED-017). */
  readonly revision: number;
}

export interface NewControlState {
  readonly junctionId: string;
  readonly timing: JunctionTiming;
  readonly now: Instant;
}

/**
 * Initial state (ED-006): AUTOMATIC, goal and desired ALL_RED, actual UNKNOWN, controller
 * UNKNOWN. A controller that has never been commanded is assumed to be in its power-on
 * fail-safe, so the first command may be ALL_RED directly (no possibly-active axis).
 */
export function createControlState({
  junctionId,
  timing,
  now,
}: NewControlState): JunctionControlState {
  return {
    junctionId,
    timing,
    mode: INITIAL_JUNCTION_STATE.mode,
    goal: { aspect: 'ALL_RED', source: 'INITIALIZATION', since: now },
    desiredAspect: INITIAL_JUNCTION_STATE.desiredAspect,
    desiredSince: now,
    actualAspect: INITIAL_JUNCTION_STATE.actualAspect,
    actualSince: null,
    possibleAspects: [],
    controllerStatus: INITIAL_JUNCTION_STATE.controllerStatus,
    pendingCommand: null,
    faultReason: null,
    emergencyAxis: null,
    manualOverride: null,
    revision: 0,
  };
}

/** Axes that might currently be green or yellow, given what is known. */
export function possiblyActiveAxes(state: JunctionControlState): Axis[] {
  const aspects: readonly SignalAspect[] =
    state.actualAspect === 'UNKNOWN' ? state.possibleAspects : [state.actualAspect];
  const axes = new Set<Axis>();
  for (const aspect of aspects) {
    const axis = activeAxisOf(aspect);
    if (axis) axes.add(axis);
  }
  return [...axes];
}

/** Synchronisation status is derived from the facts, never stored independently (ED-007). */
export function syncStatusOf(state: JunctionControlState): SyncStatus {
  if (state.pendingCommand) return 'AWAITING_CONFIRMATION';
  if (state.actualAspect === state.desiredAspect) return 'IN_SYNC';
  if (state.mode === 'DEGRADED') return 'DIVERGED';
  return 'UNKNOWN';
}
