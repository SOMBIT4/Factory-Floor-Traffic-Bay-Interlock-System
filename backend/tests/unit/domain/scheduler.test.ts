import { describe, expect, it } from 'vitest';

import {
  createControlState,
  type JunctionControlState,
} from '../../../src/domain/control/junction-control-state.js';
import { DEFAULT_TIMING, type Direction } from '../../../src/domain/junction/junction.js';
import {
  axisDemand,
  decideGoal,
  vehiclePoints,
  type WaitingVehicle,
} from '../../../src/domain/scheduling/scheduler.js';
import type { VehicleType } from '../../../src/domain/telemetry/telemetry.js';

const NOW = 1_800_000_000_000;

function waiting(
  direction: Direction,
  waitedMs: number,
  type: VehicleType = 'FORKLIFT',
): WaitingVehicle {
  return { direction, vehicleType: type, arrivedAt: NOW - waitedMs };
}

/** Settled junction: actual = goal, confirmed `sinceMs` ago, controller ONLINE. */
function settled(
  aspect: 'ALL_RED' | 'NS_GREEN' | 'EW_GREEN',
  sinceMs = 0,
  overrides: Partial<JunctionControlState> = {},
): JunctionControlState {
  return {
    ...createControlState({ junctionId: 'J', timing: DEFAULT_TIMING, now: NOW - 100_000 }),
    goal: { aspect, source: 'SCHEDULER', since: NOW - sinceMs },
    desiredAspect: aspect,
    actualAspect: aspect,
    actualSince: NOW - sinceMs,
    controllerStatus: 'ONLINE',
    ...overrides,
  };
}

describe('scoring (SCH-001, ED-012)', () => {
  it.each([
    ['TRUCK', 0, 40],
    ['FORKLIFT', 0, 30],
    ['EMPLOYEE_VEHICLE', 0, 20],
    ['TRUCK', 12_999, 52], // whole seconds only
    ['FORKLIFT', 300_000, 330],
    ['FORKLIFT', 3_600_000, 330], // wait points capped at 300
  ] as const)('%s waiting %i ms scores %i', (type, waitedMs, points) => {
    expect(vehiclePoints(waiting('NORTH', waitedMs, type), NOW)).toBe(points);
  });

  it('sums per axis (NORTH+SOUTH, EAST+WEST) and flags starvation at 45 s', () => {
    const demand = axisDemand(
      [waiting('NORTH', 0, 'TRUCK'), waiting('SOUTH', 44_999), waiting('EAST', 45_000)],
      NOW,
    );

    expect(demand.NS).toMatchObject({
      count: 2,
      score: 40 + 74,
      starved: false,
      oldestWaitMs: 44_999,
    });
    expect(demand.EW).toMatchObject({ count: 1, score: 75, starved: true });
  });
});

describe('decideGoal from ALL_RED', () => {
  it('rests in ALL_RED without demand', () => {
    expect(decideGoal(settled('ALL_RED'), [], NOW)).toMatchObject({
      kind: 'HOLD',
      reason: 'NO_DEMAND',
      recheckAt: null,
    });
  });

  it('gives the first green to the only axis with demand', () => {
    expect(decideGoal(settled('ALL_RED'), [waiting('EAST', 1_000)], NOW)).toMatchObject({
      kind: 'SWITCH',
      goal: 'EW_GREEN',
      reason: 'INITIAL_DEMAND',
    });
  });

  it('ranks starvation before score, score before wait, and NS before EW on a full tie', () => {
    const starvedEw = [
      waiting('NORTH', 0, 'TRUCK'),
      waiting('NORTH', 0, 'TRUCK'),
      waiting('EAST', 46_000, 'EMPLOYEE_VEHICLE'),
    ];
    expect(decideGoal(settled('ALL_RED'), starvedEw, NOW)).toMatchObject({ goal: 'EW_GREEN' });

    const higherNs = [waiting('NORTH', 0, 'TRUCK'), waiting('EAST', 0, 'FORKLIFT')];
    expect(decideGoal(settled('ALL_RED'), higherNs, NOW)).toMatchObject({ goal: 'NS_GREEN' });

    const equalScoreOlderEw = [
      waiting('NORTH', 2_500, 'FORKLIFT'),
      waiting('EAST', 2_900, 'FORKLIFT'),
    ];
    expect(decideGoal(settled('ALL_RED'), equalScoreOlderEw, NOW)).toMatchObject({
      goal: 'EW_GREEN',
    });

    const fullTie = [waiting('NORTH', 1_000), waiting('WEST', 1_000)];
    expect(decideGoal(settled('ALL_RED'), fullTie, NOW)).toMatchObject({ goal: 'NS_GREEN' });
  });
});

describe('decideGoal while green (SCH-005)', () => {
  it('rests in the current green when the other axis has no demand, even if empty', () => {
    expect(decideGoal(settled('NS_GREEN', 120_000), [], NOW)).toMatchObject({
      kind: 'HOLD',
      reason: 'NO_COMPETING_DEMAND',
    });
  });

  it('holds until MIN_GREEN (10 s) even against a starved axis, then switches', () => {
    const starvedEw = [waiting('EAST', 50_000)];

    expect(decideGoal(settled('NS_GREEN', 9_999), starvedEw, NOW)).toMatchObject({
      kind: 'HOLD',
      reason: 'MIN_GREEN',
      recheckAt: NOW + 1,
    });
    expect(decideGoal(settled('NS_GREEN', 10_000), starvedEw, NOW)).toMatchObject({
      kind: 'SWITCH',
      goal: 'EW_GREEN',
      reason: 'STARVATION',
    });
  });

  it('switches at MAX_GREEN (60 s) when the other axis waits', () => {
    const busyNs = Array.from({ length: 5 }, () => waiting('NORTH', 1_000, 'TRUCK'));
    const vehicles = [...busyNs, waiting('WEST', 1_000, 'EMPLOYEE_VEHICLE')];

    expect(decideGoal(settled('NS_GREEN', 59_999), vehicles, NOW)).toMatchObject({ kind: 'HOLD' });
    expect(decideGoal(settled('NS_GREEN', 60_000), vehicles, NOW)).toMatchObject({
      kind: 'SWITCH',
      reason: 'MAX_GREEN',
    });
  });

  it('switches when the current axis is empty and the other has demand', () => {
    expect(decideGoal(settled('EW_GREEN', 10_000), [waiting('NORTH', 0)], NOW)).toMatchObject({
      kind: 'SWITCH',
      goal: 'NS_GREEN',
      reason: 'CURRENT_AXIS_EMPTY',
    });
  });

  it('switches on a score lead of 20, not 19 (hysteresis)', () => {
    // NS: one forklift waiting 0 s = 30. EW: one forklift waiting 19 s = 49 / 20 s = 50.
    const lead19 = [waiting('NORTH', 0), waiting('EAST', 19_000)];
    const lead20 = [waiting('NORTH', 0), waiting('EAST', 20_000)];

    expect(decideGoal(settled('NS_GREEN', 15_000), lead19, NOW)).toMatchObject({
      kind: 'HOLD',
      reason: 'CURRENT_AXIS_PREFERRED',
      recheckAt: NOW + 1_000,
    });
    expect(decideGoal(settled('NS_GREEN', 15_000), lead20, NOW)).toMatchObject({
      kind: 'SWITCH',
      reason: 'SCORE_ADVANTAGE',
      details: { green_elapsed_ms: 15_000 },
    });
  });

  it('re-checks no later than MAX_GREEN while holding', () => {
    const vehicles = [
      waiting('NORTH', 0, 'TRUCK'),
      waiting('NORTH', 0, 'TRUCK'),
      waiting('EAST', 0),
    ];

    expect(decideGoal(settled('NS_GREEN', 59_500), vehicles, NOW)).toMatchObject({
      recheckAt: NOW + 500,
    });
  });
});

describe('decideGoal stays out of the way', () => {
  it.each(['MANUAL', 'EMERGENCY', 'DEGRADED'] as const)('does nothing in %s mode', (mode) => {
    expect(decideGoal(settled('ALL_RED', 0, { mode }), [waiting('EAST', 0)], NOW)).toEqual({
      kind: 'IDLE',
      reason: 'NOT_AUTOMATIC',
    });
  });

  it('does nothing while a transition is in progress', () => {
    const transitioning = settled('NS_GREEN', 20_000, {
      goal: { aspect: 'EW_GREEN', source: 'SCHEDULER', since: NOW },
    });
    expect(decideGoal(transitioning, [waiting('NORTH', 0)], NOW)).toEqual({
      kind: 'IDLE',
      reason: 'IN_TRANSITION',
    });
  });

  it('is deterministic', () => {
    const vehicles = [waiting('NORTH', 3_000, 'TRUCK'), waiting('EAST', 40_000)];
    expect(decideGoal(settled('NS_GREEN', 30_000), vehicles, NOW)).toEqual(
      decideGoal(settled('NS_GREEN', 30_000), vehicles, NOW),
    );
  });
});
