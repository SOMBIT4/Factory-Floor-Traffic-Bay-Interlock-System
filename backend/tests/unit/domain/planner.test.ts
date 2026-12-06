import { describe, expect, it } from 'vitest';

import {
  createControlState,
  type JunctionControlState,
} from '../../../src/domain/control/junction-control-state.js';
import { nextStep } from '../../../src/domain/control/planner.js';
import { GOAL_ASPECTS, type GoalAspect } from '../../../src/domain/junction/aspects.js';
import {
  DEFAULT_TIMING,
  SIGNAL_ASPECTS,
  type SignalAspect,
} from '../../../src/domain/junction/junction.js';
import { isAllowedTransition } from '../../../src/domain/safety/transition-graph.js';

function at(actual: SignalAspect, goal: GoalAspect): JunctionControlState {
  return {
    ...createControlState({ junctionId: 'J', timing: DEFAULT_TIMING, now: 0 }),
    actualAspect: actual,
    actualSince: 0,
    goal: { aspect: goal, source: 'SCHEDULER', since: 0 },
  };
}

/** Follows the planner from `actual` until the goal is reached, as if every step were confirmed. */
function path(actual: SignalAspect, goal: GoalAspect): SignalAspect[] {
  const steps: SignalAspect[] = [];
  let current = actual;
  for (let i = 0; i < 10; i++) {
    const step = nextStep(at(current, goal));
    if (step === null) return steps;
    steps.push(step);
    current = step;
  }
  throw new Error(`No path from ${actual} to ${goal}`);
}

describe('planner', () => {
  it.each([
    ['ALL_RED', 'NS_GREEN', ['NS_GREEN']],
    ['NS_GREEN', 'EW_GREEN', ['NS_YELLOW', 'ALL_RED', 'EW_GREEN']],
    ['EW_GREEN', 'ALL_RED', ['EW_YELLOW', 'ALL_RED']],
    ['NS_YELLOW', 'NS_GREEN', ['ALL_RED', 'NS_GREEN']],
    ['NS_GREEN', 'NS_GREEN', []],
  ] as const)('%s -> %s goes %j', (actual, goal, expected) => {
    expect(path(actual, goal)).toEqual(expected);
  });

  it.each(SIGNAL_ASPECTS.flatMap((actual) => GOAL_ASPECTS.map((goal) => [actual, goal] as const)))(
    'from %s to %s every step is an allowed transition and the goal is reached',
    (actual, goal) => {
      let previous: SignalAspect = actual;
      const steps = path(actual, goal);
      for (const step of steps) {
        expect(isAllowedTransition(previous, step)).toBe(true);
        previous = step;
      }
      expect(previous).toBe(goal);
    },
  );

  it('proposes nothing while a command is pending', () => {
    const state = {
      ...at('ALL_RED', 'NS_GREEN'),
      pendingCommand: {
        commandId: 'c1',
        from: 'ALL_RED' as const,
        target: 'NS_GREEN' as const,
        issuedAt: 0,
        ackDeadline: 3000,
      },
    };

    expect(nextStep(state)).toBeNull();
  });

  it.each([
    [[], 'ALL_RED'],
    [['ALL_RED'], 'ALL_RED'],
    [['NS_GREEN', 'NS_YELLOW'], 'NS_YELLOW'],
    [['ALL_RED', 'EW_GREEN'], 'EW_YELLOW'],
    [['NS_GREEN', 'EW_GREEN'], 'ALL_RED'],
  ] as const)('from UNKNOWN with possible %j descends via %s', (possible, expected) => {
    const state = {
      ...at('ALL_RED', 'NS_GREEN'),
      actualAspect: 'UNKNOWN' as const,
      actualSince: null,
      possibleAspects: possible,
    };

    expect(nextStep(state)).toBe(expected);
  });
});
