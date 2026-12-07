import type { Instant, JunctionControlState } from '../control/junction-control-state.js';
import {
  activeAxisOf,
  axisOfDirection,
  greenFor,
  type Axis,
  type GoalAspect,
} from '../junction/aspects.js';
import type { Direction } from '../junction/junction.js';
import type { VehicleType } from '../telemetry/telemetry.js';

/**
 * Deterministic traffic scheduling (ED-012, SCH-001..005). Pure: same input, same decision.
 * The scheduler only chooses the junction's GOAL; the safety state machine and kernel decide
 * when (and through which clearance steps) the signals may actually change.
 */

/** Base points every waiting vehicle contributes. */
export const BASE_POINTS = 10;

/**
 * Priority points per vehicle type (ED-012). EMERGENCY vehicles are not scored: they preempt
 * through EMERGENCY mode (ED-013). The entry only completes the type map.
 */
export const PRIORITY_POINTS: Readonly<Record<VehicleType, number>> = {
  EMERGENCY: 0,
  TRUCK: 30,
  FORKLIFT: 20,
  EMPLOYEE_VEHICLE: 10,
};

/** Waiting time adds one point per whole second, capped at 300 (5 minutes). */
export const MAX_WAIT_POINTS = 300;
/** An axis whose oldest vehicle has waited this long is starved and wins after MIN_GREEN. */
export const STARVATION_MS = 45_000;
/** The other axis must lead by at least this many points to take the green (hysteresis). */
export const SWITCH_MARGIN = 20;
/** Re-check interval while the other axis has demand (scores grow with waiting time). */
export const RECHECK_MS = 1_000;

export interface WaitingVehicle {
  readonly vehicleType: VehicleType;
  readonly direction: Direction;
  /** Server receive time of the arrival (ED-011). */
  readonly arrivedAt: Instant;
}

export interface AxisDemand {
  readonly count: number;
  readonly emergencyCount: number;
  readonly score: number;
  /** Wait of the longest-waiting vehicle, or null when the axis is empty. */
  readonly oldestWaitMs: number | null;
  readonly starved: boolean;
}

export type Demand = Readonly<Record<Axis, AxisDemand>>;

/** Whole seconds waited (floored, never negative): deterministic integer points. */
export function waitSeconds(arrivedAt: Instant, now: Instant): number {
  return Math.max(0, Math.floor((now - arrivedAt) / 1000));
}

/** points(v) = 10 + PRIORITY(type) + min(wait_s, 300). */
export function vehiclePoints(vehicle: WaitingVehicle, now: Instant): number {
  return (
    BASE_POINTS +
    PRIORITY_POINTS[vehicle.vehicleType] +
    Math.min(waitSeconds(vehicle.arrivedAt, now), MAX_WAIT_POINTS)
  );
}

/** score(axis) = sum of its vehicles' points; starved when the oldest wait >= 45 s. */
export function axisDemand(vehicles: readonly WaitingVehicle[], now: Instant): Demand {
  const empty = (): {
    count: number;
    emergencyCount: number;
    score: number;
    oldest: number | null;
  } => ({
    count: 0,
    emergencyCount: 0,
    score: 0,
    oldest: null,
  });
  const acc = { NS: empty(), EW: empty() };
  for (const vehicle of vehicles) {
    const axis = acc[axisOfDirection(vehicle.direction)];
    if (vehicle.vehicleType === 'EMERGENCY') {
      // Emergency vehicles preempt through EMERGENCY mode (ED-013); they are not scored.
      axis.emergencyCount += 1;
      continue;
    }
    axis.count += 1;
    axis.score += vehiclePoints(vehicle, now);
    axis.oldest =
      axis.oldest === null ? vehicle.arrivedAt : Math.min(axis.oldest, vehicle.arrivedAt);
  }
  const finish = (a: ReturnType<typeof empty>): AxisDemand => {
    const oldestWaitMs = a.oldest === null ? null : Math.max(0, now - a.oldest);
    return {
      count: a.count,
      emergencyCount: a.emergencyCount,
      score: a.score,
      oldestWaitMs,
      starved: oldestWaitMs !== null && oldestWaitMs >= STARVATION_MS,
    };
  };
  return { NS: finish(acc.NS), EW: finish(acc.EW) };
}

export const SWITCH_REASONS = [
  'INITIAL_DEMAND',
  'STARVATION',
  'MAX_GREEN',
  'CURRENT_AXIS_EMPTY',
  'SCORE_ADVANTAGE',
] as const;
export type SwitchReason = (typeof SWITCH_REASONS)[number];

export type HoldReason =
  'NO_DEMAND' | 'NO_COMPETING_DEMAND' | 'MIN_GREEN' | 'CURRENT_AXIS_PREFERRED';

export type ScheduleDecision =
  /** The scheduler does not act: not AUTOMATIC, or the junction is mid-transition. */
  | { readonly kind: 'IDLE'; readonly reason: 'NOT_AUTOMATIC' | 'IN_TRANSITION' }
  | {
      readonly kind: 'HOLD';
      readonly reason: HoldReason;
      readonly demand: Demand;
      /** When to evaluate again, or null if only a new input can change the decision. */
      readonly recheckAt: Instant | null;
    }
  | {
      readonly kind: 'SWITCH';
      readonly goal: GoalAspect;
      readonly reason: SwitchReason;
      readonly demand: Demand;
      readonly details: Readonly<Record<string, unknown>>;
    };

function otherAxis(axis: Axis): Axis {
  return axis === 'NS' ? 'EW' : 'NS';
}

/**
 * Rank key for choosing a green from ALL_RED: starved first, then higher score, then the
 * longer-waiting oldest vehicle (stands in for "longest red", ED-061), then NS before EW.
 */
function rankAxes(demand: Demand): Axis[] {
  const key = (axis: Axis) => demand[axis];
  return (['NS', 'EW'] as const)
    .filter((axis) => key(axis).count > 0)
    .sort((a, b) => {
      const x = key(a);
      const y = key(b);
      if (x.starved !== y.starved) return x.starved ? -1 : 1;
      if (x.score !== y.score) return y.score - x.score;
      if ((x.oldestWaitMs ?? 0) !== (y.oldestWaitMs ?? 0)) {
        return (y.oldestWaitMs ?? 0) - (x.oldestWaitMs ?? 0);
      }
      return a === 'NS' ? -1 : 1;
    });
}

function summary(demand: Demand): Record<string, unknown> {
  const axis = (a: AxisDemand) => ({
    count: a.count,
    score: a.score,
    oldest_wait_s: a.oldestWaitMs === null ? null : Math.floor(a.oldestWaitMs / 1000),
    starved: a.starved,
  });
  return { NS: axis(demand.NS), EW: axis(demand.EW) };
}

/**
 * Decides the junction's next goal (ED-012):
 * - acts only in AUTOMATIC and when settled (no pending command, actual = goal);
 * - ALL_RED: rest without demand, otherwise green for the best-ranked axis;
 * - green on C, other axis O: hold if O has no demand or C is younger than MIN_GREEN; switch
 *   if O is starved, MAX_GREEN reached, C is empty, or score(O) >= score(C) + 20; else hold
 *   and re-check in 1 s.
 */
export function decideGoal(
  state: JunctionControlState,
  vehicles: readonly WaitingVehicle[],
  now: Instant,
): ScheduleDecision {
  if (state.mode !== 'AUTOMATIC') return { kind: 'IDLE', reason: 'NOT_AUTOMATIC' };
  if (state.pendingCommand || state.actualAspect !== state.goal.aspect) {
    return { kind: 'IDLE', reason: 'IN_TRANSITION' };
  }

  const demand = axisDemand(vehicles, now);
  const actual = state.actualAspect;

  if (actual === 'ALL_RED') {
    const [best] = rankAxes(demand);
    if (!best) return { kind: 'HOLD', reason: 'NO_DEMAND', demand, recheckAt: null };
    return {
      kind: 'SWITCH',
      goal: greenFor(best),
      reason: 'INITIAL_DEMAND',
      demand,
      details: { scheduling: summary(demand) },
    };
  }

  const current = activeAxisOf(actual);
  if (current === null || state.actualSince === null) {
    // Settled on something other than a green or ALL_RED is impossible; refuse to decide.
    return { kind: 'IDLE', reason: 'IN_TRANSITION' };
  }
  const other = otherAxis(current);
  const elapsed = now - state.actualSince;
  const { minGreenMs, maxGreenMs } = state.timing;

  if (demand[other].count === 0) {
    return { kind: 'HOLD', reason: 'NO_COMPETING_DEMAND', demand, recheckAt: null };
  }
  if (elapsed < minGreenMs) {
    return { kind: 'HOLD', reason: 'MIN_GREEN', demand, recheckAt: state.actualSince + minGreenMs };
  }

  const switchTo = (reason: SwitchReason): ScheduleDecision => ({
    kind: 'SWITCH',
    goal: greenFor(other),
    reason,
    demand,
    details: { green_elapsed_ms: elapsed, scheduling: summary(demand) },
  });
  if (demand[other].starved) return switchTo('STARVATION');
  if (elapsed >= maxGreenMs) return switchTo('MAX_GREEN');
  if (demand[current].count === 0) return switchTo('CURRENT_AXIS_EMPTY');
  if (demand[other].score >= demand[current].score + SWITCH_MARGIN)
    return switchTo('SCORE_ADVANTAGE');

  return {
    kind: 'HOLD',
    reason: 'CURRENT_AXIS_PREFERRED',
    demand,
    recheckAt: Math.min(now + RECHECK_MS, state.actualSince + maxGreenMs),
  };
}

/** Axis of the oldest waiting emergency vehicle (FIFO, ED-013) and how many are waiting. */
export function oldestEmergency(
  vehicles: readonly WaitingVehicle[],
): { readonly axis: Axis; readonly count: number } | null {
  const emergencies = vehicles
    .filter((vehicle) => vehicle.vehicleType === 'EMERGENCY')
    .sort((a, b) => a.arrivedAt - b.arrivedAt || (a.direction < b.direction ? -1 : 1));
  const [first] = emergencies;
  return first ? { axis: axisOfDirection(first.direction), count: emergencies.length } : null;
}
