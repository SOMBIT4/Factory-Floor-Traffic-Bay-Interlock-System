import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ControlEvent } from '../../src/domain/control/control-events.js';
import {
  createControlState,
  DEFAULT_CONTROL_POLICY,
  type JunctionControlState,
} from '../../src/domain/control/junction-control-state.js';
import { applyControlEvent } from '../../src/domain/control/junction-state-machine.js';
import { activeAxisOf, axisOfDirection } from '../../src/domain/junction/aspects.js';
import { DEFAULT_TIMING, DIRECTIONS, type Direction } from '../../src/domain/junction/junction.js';
import {
  decideGoal,
  RECHECK_MS,
  STARVATION_MS,
  type WaitingVehicle,
} from '../../src/domain/scheduling/scheduler.js';
import { isAllowedTransition } from '../../src/domain/safety/transition-graph.js';
import { VEHICLE_TYPES, type VehicleType } from '../../src/domain/telemetry/telemetry.js';

/**
 * Scheduling properties (SCH-001, SCH-003, SCH-005) over the REAL state machine + scheduler,
 * driven by a discrete-event simulation with a responsive fake controller (ACK after 200 ms)
 * and random traffic. FC_NUM_RUNS / FC_SEED apply.
 */
const NUM_RUNS = Number(process.env.FC_NUM_RUNS ?? 200);
const SEED = process.env.FC_SEED === undefined ? undefined : Number(process.env.FC_SEED);
const params = { numRuns: NUM_RUNS, ...(SEED === undefined ? {} : { seed: SEED }) };

const ACK_LATENCY_MS = 200;
const CLEAR_AFTER_GREEN_MS = 1_500;
/**
 * Worst-case wait for a vehicle: its axis becomes starved after 45 s, the scheduler notices
 * within one re-check, then the other axis clears through yellow and all-red, and three
 * commands are confirmed. Starvation (45 s) is shorter than MAX_GREEN (60 s), so it dominates.
 */
const WAIT_BOUND_MS =
  STARVATION_MS +
  RECHECK_MS +
  DEFAULT_TIMING.yellowMs +
  DEFAULT_TIMING.allRedMs +
  3 * ACK_LATENCY_MS +
  1_000;

interface Arrival {
  readonly at: number;
  readonly direction: Direction;
  readonly type: VehicleType;
}

interface Vehicle extends WaitingVehicle {
  readonly id: number;
  servedAt: number | null;
}

interface Outcome {
  readonly vehicles: Vehicle[];
  readonly violations: string[];
  readonly decisions: string[];
}

function simulate(arrivals: readonly Arrival[], horizon: number): Outcome {
  let state: JunctionControlState = createControlState({
    junctionId: 'J_SCHED',
    timing: DEFAULT_TIMING,
    now: 0,
  });
  const queue: { at: number; seq: number; run: (now: number) => void }[] = [];
  let seq = 0;
  let ids = 0;
  const schedule = (at: number, run: (now: number) => void) => queue.push({ at, seq: seq++, run });
  const waiting: Vehicle[] = [];
  const all: Vehicle[] = [];
  const violations: string[] = [];
  const decisions: string[] = [];
  let greenConfirmedAt: number | null = null;

  const serveIfGreen = (now: number) => {
    const axis = state.actualAspect === 'UNKNOWN' ? null : activeAxisOf(state.actualAspect);
    if (axis === null || !state.actualAspect.endsWith('GREEN')) return;
    for (const vehicle of waiting) {
      if (vehicle.servedAt === null && axisOfDirection(vehicle.direction) === axis) {
        vehicle.servedAt = now;
        schedule(now + CLEAR_AFTER_GREEN_MS, (t) => {
          waiting.splice(waiting.indexOf(vehicle), 1);
          step({ type: 'TICK' }, t);
        });
      }
    }
  };

  const apply = (event: ControlEvent, now: number) => {
    const before = state;
    const result = applyControlEvent(state, event, {
      now,
      nextCommandId: () => `cmd-${String(ids++)}`,
      policy: DEFAULT_CONTROL_POLICY,
    });
    state = result.state;
    for (const effect of result.effects) {
      if (effect.type === 'ISSUE_COMMAND') {
        const { command } = effect;
        if (!isAllowedTransition(command.from, command.target)) {
          violations.push(`forbidden ${command.from}->${command.target}`);
        }
        schedule(now + ACK_LATENCY_MS, (t) => {
          step({ type: 'CONTROLLER_FEEDBACK', commandId: command.commandId, status: 'ACK' }, t);
        });
      } else if (effect.type === 'SCHEDULE_WAKEUP') {
        schedule(effect.at, (t) => {
          step({ type: 'TICK' }, t);
        });
      }
    }
    if (state.actualAspect !== before.actualAspect && state.actualAspect.endsWith('GREEN')) {
      greenConfirmedAt = now;
    }
  };

  /** One input as the control service handles it: event, then the scheduler on the result. */
  function step(event: ControlEvent, now: number) {
    apply(event, now);
    const decision = decideGoal(state, waiting, now);
    if (decision.kind === 'HOLD' && decision.recheckAt !== null) {
      schedule(decision.recheckAt, (t) => {
        step({ type: 'TICK' }, t);
      });
    } else if (decision.kind === 'SWITCH') {
      if (
        greenConfirmedAt !== null &&
        state.actualAspect.endsWith('GREEN') &&
        now - greenConfirmedAt < state.timing.minGreenMs
      ) {
        violations.push(`switched after ${String(now - greenConfirmedAt)} ms of green`);
      }
      decisions.push(`${String(now)}:${decision.reason}:${decision.goal}`);
      apply({ type: 'GOAL_REQUESTED', goal: decision.goal, source: 'SCHEDULER' }, now);
    }
    serveIfGreen(now);
  }

  schedule(0, (t) => {
    step({ type: 'TICK' }, t);
  });
  for (const arrival of arrivals) {
    schedule(arrival.at, (t) => {
      const vehicle: Vehicle = {
        id: all.length,
        direction: arrival.direction,
        vehicleType: arrival.type,
        arrivedAt: t,
        servedAt: null,
      };
      all.push(vehicle);
      waiting.push(vehicle);
      step({ type: 'TICK' }, t);
    });
  }

  for (let guard = 0; guard < 100_000; guard++) {
    queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const next = queue.shift();
    if (!next || next.at > horizon) break;
    next.run(next.at);
  }
  return { vehicles: all, violations, decisions };
}

const arrival: fc.Arbitrary<Arrival> = fc.record({
  at: fc.integer({ min: 0, max: 300_000 }),
  direction: fc.constantFrom(...DIRECTIONS),
  // Emergency vehicles are served by EMERGENCY mode (ED-013), not by the scheduler.
  type: fc.constantFrom(...VEHICLE_TYPES.filter((type) => type !== 'EMERGENCY')),
});
/**
 * Rush hour: trucks arrive on one axis every 700 ms for 90 s while a single low-priority
 * vehicle waits on the other axis - the situation starvation protection exists for.
 */
const rushHour: fc.Arbitrary<Arrival[]> = fc
  .record({
    busy: fc.constantFrom<Direction[]>(['NORTH', 'SOUTH'], ['EAST', 'WEST']),
    start: fc.integer({ min: 0, max: 60_000 }),
    loneDelay: fc.integer({ min: 0, max: 20_000 }),
    extra: fc.array(arrival, { maxLength: 10 }),
  })
  .map(({ busy, start, loneDelay, extra }) => {
    const trucks = Array.from({ length: Math.floor(90_000 / 700) }, (_, i) => ({
      at: start + i * 700,
      direction: busy[i % 2] ?? 'NORTH',
      type: 'TRUCK' as const,
    }));
    const lone: Arrival = {
      at: start + loneDelay,
      direction: busy[0] === 'NORTH' ? 'EAST' : 'NORTH',
      type: 'EMPLOYEE_VEHICLE',
    };
    return [...trucks, lone, ...extra];
  });

const traffic = fc.oneof(fc.array(arrival, { maxLength: 80 }), rushHour);
const HORIZON = 300_000 + 2 * WAIT_BOUND_MS;

/** Rush-hour simulations are heavy; large FC_NUM_RUNS values need more than the default 5 s. */
const PROPERTY_TIMEOUT_MS = 120_000;

describe('scheduling properties', { timeout: PROPERTY_TIMEOUT_MS }, () => {
  it(`never lets a vehicle wait longer than ${String(WAIT_BOUND_MS)} ms (no starvation)`, () => {
    fc.assert(
      fc.property(traffic, (arrivals) => {
        const { vehicles, violations } = simulate(arrivals, HORIZON);
        expect(violations).toEqual([]);
        for (const vehicle of vehicles) {
          expect(vehicle.servedAt, `vehicle ${String(vehicle.id)} never served`).not.toBeNull();
          expect((vehicle.servedAt ?? Infinity) - vehicle.arrivedAt).toBeLessThanOrEqual(
            WAIT_BOUND_MS,
          );
        }
      }),
      params,
    );
  });

  it('never switches away from a green before MIN_GREEN and only issues allowed transitions', () => {
    fc.assert(
      fc.property(traffic, (arrivals) => {
        expect(simulate(arrivals, HORIZON).violations).toEqual([]);
      }),
      params,
    );
  });

  it('is deterministic: the same traffic produces the same decisions', () => {
    fc.assert(
      fc.property(fc.array(arrival, { maxLength: 40 }), (arrivals) => {
        expect(simulate(arrivals, HORIZON).decisions).toEqual(
          simulate(arrivals, HORIZON).decisions,
        );
      }),
      { ...params, numRuns: Math.max(50, Math.floor(NUM_RUNS / 4)) },
    );
  });

  it('exercises every switch reason (guards against a vacuous generator)', () => {
    const reasons = new Set<string>();
    fc.assert(
      fc.property(traffic, (arrivals) => {
        for (const decision of simulate(arrivals, HORIZON).decisions) {
          reasons.add(decision.split(':')[1] ?? '');
        }
      }),
      params,
    );
    expect([...reasons]).toEqual(
      expect.arrayContaining([
        'INITIAL_DEMAND',
        'CURRENT_AXIS_EMPTY',
        'SCORE_ADVANTAGE',
        'STARVATION',
      ]),
    );
  });
});
