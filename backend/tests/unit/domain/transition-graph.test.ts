import { describe, expect, it } from 'vitest';

import {
  DEFAULT_TIMING,
  OBSERVED_ASPECTS,
  SIGNAL_ASPECTS,
} from '../../../src/domain/junction/junction.js';
import {
  clearanceHoldMs,
  isAllowedTransition,
} from '../../../src/domain/safety/transition-graph.js';

/** The complete list of permitted edges (ED-003). Every other pair must be refused. */
const EXPECTED_EDGES = new Set([
  'UNKNOWN->ALL_RED',
  'UNKNOWN->NS_YELLOW',
  'UNKNOWN->EW_YELLOW',
  'ALL_RED->NS_GREEN',
  'ALL_RED->EW_GREEN',
  'NS_GREEN->NS_YELLOW',
  'NS_YELLOW->ALL_RED',
  'EW_GREEN->EW_YELLOW',
  'EW_YELLOW->ALL_RED',
]);

const ALL_PAIRS = OBSERVED_ASPECTS.flatMap((from) =>
  SIGNAL_ASPECTS.map((to) => [from, to] as const),
);

describe('transition graph (SAF-002, SAF-003)', () => {
  it.each(ALL_PAIRS)('%s -> %s matches the approved graph', (from, to) => {
    expect(isAllowedTransition(from, to)).toBe(EXPECTED_EDGES.has(`${from}->${to}`));
  });

  it.each([
    ['NS_GREEN', 'EW_GREEN', 'green to green'],
    ['NS_GREEN', 'ALL_RED', 'green skipping yellow'],
    ['NS_YELLOW', 'NS_GREEN', 'yellow back to green'],
    ['NS_GREEN', 'EW_YELLOW', 'green to the other axis'],
    ['UNKNOWN', 'NS_GREEN', 'green from an unknown state'],
  ] as const)('forbids %s -> %s (%s)', (from, to, label) => {
    expect(isAllowedTransition(from, to), label).toBe(false);
  });

  it('requires the configured yellow and all-red clearance, and no hold on green', () => {
    const timing = { ...DEFAULT_TIMING, yellowMs: 6000, allRedMs: 3000 };

    expect(clearanceHoldMs('NS_YELLOW', timing)).toBe(6000);
    expect(clearanceHoldMs('EW_YELLOW', timing)).toBe(6000);
    expect(clearanceHoldMs('ALL_RED', timing)).toBe(3000);
    expect(clearanceHoldMs('NS_GREEN', timing)).toBe(0);
    expect(clearanceHoldMs('UNKNOWN', timing)).toBe(0);
  });
});
