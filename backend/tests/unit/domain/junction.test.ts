import { describe, expect, it } from 'vitest';

import {
  DEFAULT_TIMING,
  INITIAL_JUNCTION_STATE,
  OBSERVED_ASPECTS,
  signalsForAspect,
  validateTiming,
} from '../../../src/domain/junction/junction.js';

describe('junction timing rules', () => {
  it('accepts the defaults (5 s yellow, 2 s all-red, 10 s / 60 s green)', () => {
    expect(DEFAULT_TIMING).toEqual({
      yellowMs: 5_000,
      allRedMs: 2_000,
      minGreenMs: 10_000,
      maxGreenMs: 60_000,
    });
    expect(validateTiming(DEFAULT_TIMING)).toEqual([]);
  });

  it.each([
    ['yellowMs', { yellowMs: 4_999 }],
    ['allRedMs', { allRedMs: 1_999 }],
    ['minGreenMs', { minGreenMs: 4_999 }],
    ['maxGreenMs', { maxGreenMs: 600_001 }],
    ['yellowMs', { yellowMs: 5_000.5 }],
  ] as const)('rejects %s outside its safe range', (field, override) => {
    const violations = validateTiming({ ...DEFAULT_TIMING, ...override });

    expect(violations.map((violation) => violation.field)).toContain(field);
  });

  it('rejects max green shorter than min green', () => {
    const violations = validateTiming({
      ...DEFAULT_TIMING,
      minGreenMs: 30_000,
      maxGreenMs: 20_000,
    });

    expect(violations).toEqual([
      { field: 'maxGreenMs', message: 'must be greater than or equal to minGreenMs' },
    ]);
  });

  it('allows clearance intervals to be configured upwards', () => {
    expect(validateTiming({ ...DEFAULT_TIMING, yellowMs: 8_000, allRedMs: 4_000 })).toEqual([]);
  });
});

describe('initial junction state (ED-006)', () => {
  it('starts in AUTOMATIC with ALL_RED desired and nothing confirmed', () => {
    expect(INITIAL_JUNCTION_STATE).toEqual({
      mode: 'AUTOMATIC',
      desiredAspect: 'ALL_RED',
      actualAspect: 'UNKNOWN',
      controllerStatus: 'UNKNOWN',
      syncStatus: 'UNKNOWN',
    });
  });
});

describe('signalsForAspect', () => {
  it.each(OBSERVED_ASPECTS)('never shows a conflicting axis as non-red for %s', (aspect) => {
    const signals = signalsForAspect(aspect);
    const nsActive = [signals.NORTH, signals.SOUTH].some((c) => c === 'GREEN' || c === 'YELLOW');
    const ewActive = [signals.EAST, signals.WEST].some((c) => c === 'GREEN' || c === 'YELLOW');

    expect(nsActive && ewActive).toBe(false);
    expect(signals.NORTH).toBe(signals.SOUTH);
    expect(signals.EAST).toBe(signals.WEST);
  });

  it('maps NS_GREEN to green north/south and red east/west', () => {
    expect(signalsForAspect('NS_GREEN')).toEqual({
      NORTH: 'GREEN',
      SOUTH: 'GREEN',
      EAST: 'RED',
      WEST: 'RED',
    });
  });

  it('reports UNKNOWN for every direction when the actual state is unknown', () => {
    expect(Object.values(signalsForAspect('UNKNOWN'))).toEqual([
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
    ]);
  });
});
