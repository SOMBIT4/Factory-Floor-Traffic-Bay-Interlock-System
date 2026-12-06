import { describe, expect, it } from 'vitest';

import {
  createControlState,
  type JunctionControlState,
} from '../../../src/domain/control/junction-control-state.js';
import { DEFAULT_TIMING } from '../../../src/domain/junction/junction.js';
import { authorize } from '../../../src/domain/safety/safety-kernel.js';

const T = 1_000_000;

/** A junction whose controller confirmed `actual` at time T and is ONLINE. */
function confirmed(
  actual: JunctionControlState['actualAspect'],
  overrides: Partial<JunctionControlState> = {},
): JunctionControlState {
  return {
    ...createControlState({ junctionId: 'J', timing: DEFAULT_TIMING, now: T }),
    actualAspect: actual,
    actualSince: actual === 'UNKNOWN' ? null : T,
    desiredAspect: actual === 'UNKNOWN' ? 'ALL_RED' : actual,
    controllerStatus: 'ONLINE',
    ...overrides,
  };
}

describe('safety kernel (SAF-010: the single gate for every command)', () => {
  it('allows green after the all-red clearance has elapsed', () => {
    expect(authorize(confirmed('ALL_RED'), 'NS_GREEN', T + 2000)).toEqual({ allowed: true });
  });

  it('holds all-red for all_red_ms from confirmation (1 ms early is refused)', () => {
    expect(authorize(confirmed('ALL_RED'), 'NS_GREEN', T + 1999)).toMatchObject({
      allowed: false,
      code: 'CLEARANCE_NOT_ELAPSED',
      earliestAt: T + 2000,
    });
  });

  it('holds yellow for yellow_ms from confirmation (1 ms early is refused)', () => {
    expect(authorize(confirmed('NS_YELLOW'), 'ALL_RED', T + 4999)).toMatchObject({
      code: 'CLEARANCE_NOT_ELAPSED',
      earliestAt: T + 5000,
    });
    expect(authorize(confirmed('NS_YELLOW'), 'ALL_RED', T + 5000)).toEqual({ allowed: true });
  });

  it('uses the configured (longer) clearance of the junction', () => {
    const state = confirmed('EW_YELLOW', { timing: { ...DEFAULT_TIMING, yellowMs: 8000 } });

    expect(authorize(state, 'ALL_RED', T + 7999)).toMatchObject({ code: 'CLEARANCE_NOT_ELAPSED' });
    expect(authorize(state, 'ALL_RED', T + 8000)).toEqual({ allowed: true });
  });

  it('lets green end immediately (minimum green is scheduling policy, not an interlock)', () => {
    expect(authorize(confirmed('NS_GREEN'), 'NS_YELLOW', T)).toEqual({ allowed: true });
  });

  it.each([
    ['NS_GREEN', 'EW_GREEN'],
    ['NS_GREEN', 'ALL_RED'],
    ['NS_YELLOW', 'NS_GREEN'],
    ['EW_GREEN', 'NS_YELLOW'],
  ] as const)('refuses the forbidden edge %s -> %s however long it has been held', (from, to) => {
    expect(authorize(confirmed(from), to, T + 600_000)).toMatchObject({
      code: 'INVALID_TRANSITION',
    });
  });

  it('allows only one command in flight', () => {
    const state = confirmed('ALL_RED', {
      pendingCommand: {
        commandId: 'c1',
        from: 'ALL_RED',
        target: 'NS_GREEN',
        issuedAt: T + 2000,
        ackDeadline: T + 5000,
      },
    });

    expect(authorize(state, 'EW_GREEN', T + 9000)).toMatchObject({ code: 'COMMAND_IN_FLIGHT' });
  });

  it('refuses every command to an OFFLINE controller', () => {
    const state = confirmed('NS_GREEN', { controllerStatus: 'OFFLINE' });

    expect(authorize(state, 'NS_YELLOW', T + 10_000)).toMatchObject({
      code: 'CONTROLLER_NOT_ONLINE',
    });
  });

  it('refuses green while DEGRADED but still allows the fail-safe yellow', () => {
    const degraded = confirmed('ALL_RED', { mode: 'DEGRADED' });

    expect(authorize(degraded, 'NS_GREEN', T + 10_000)).toMatchObject({
      code: 'JUNCTION_DEGRADED',
    });
    expect(authorize(confirmed('NS_GREEN', { mode: 'DEGRADED' }), 'NS_YELLOW', T)).toEqual({
      allowed: true,
    });
  });

  it('refuses green from an unknown actual state', () => {
    expect(authorize(confirmed('UNKNOWN'), 'NS_GREEN', T)).toMatchObject({
      code: 'ACTUAL_STATE_UNKNOWN',
    });
  });

  it('refuses green unless the controller is confirmed ONLINE', () => {
    const state = confirmed('ALL_RED', { controllerStatus: 'UNKNOWN' });

    expect(authorize(state, 'NS_GREEN', T + 10_000)).toMatchObject({
      code: 'CONTROLLER_NOT_ONLINE',
    });
  });

  it('allows ALL_RED directly from UNKNOWN when no axis can be active (new junction)', () => {
    const fresh = createControlState({ junctionId: 'J', timing: DEFAULT_TIMING, now: T });

    expect(authorize(fresh, 'ALL_RED', T)).toEqual({ allowed: true });
  });

  it('forces a possibly-active axis to be cleared through its own yellow (ED-018)', () => {
    const state = confirmed('UNKNOWN', { possibleAspects: ['NS_GREEN', 'NS_YELLOW'] });

    expect(authorize(state, 'ALL_RED', T)).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(authorize(state, 'EW_YELLOW', T)).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(authorize(state, 'NS_YELLOW', T)).toEqual({ allowed: true });
  });

  it('goes straight to ALL_RED when both axes may be active (conflicting report)', () => {
    const state = confirmed('UNKNOWN', { possibleAspects: ['NS_GREEN', 'EW_GREEN'] });

    expect(authorize(state, 'NS_YELLOW', T)).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(authorize(state, 'ALL_RED', T)).toEqual({ allowed: true });
  });

  it('reports ALREADY_IN_TARGET for a no-op', () => {
    expect(authorize(confirmed('ALL_RED'), 'ALL_RED', T + 10_000)).toMatchObject({
      code: 'ALREADY_IN_TARGET',
    });
  });

  it('refuses rather than guesses when a known aspect has no confirmation time', () => {
    const state = confirmed('NS_YELLOW', { actualSince: null });

    expect(authorize(state, 'ALL_RED', T + 600_000)).toMatchObject({
      code: 'ACTUAL_STATE_UNKNOWN',
    });
  });
});
