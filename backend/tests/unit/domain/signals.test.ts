import { describe, expect, it } from 'vitest';

import {
  activeAxisOf,
  axisOfDirection,
  greenFor,
  isGreen,
  phaseOf,
  yellowFor,
} from '../../../src/domain/junction/aspects.js';
import { SIGNAL_ASPECTS, signalsForAspect } from '../../../src/domain/junction/junction.js';
import { classifyReportedSignals } from '../../../src/domain/junction/reported-signals.js';

describe('aspect helpers', () => {
  it.each([
    ['NS_GREEN', 'NS', 'GREEN'],
    ['NS_YELLOW', 'NS', 'YELLOW'],
    ['EW_GREEN', 'EW', 'GREEN'],
    ['EW_YELLOW', 'EW', 'YELLOW'],
    ['ALL_RED', null, 'ALL_RED'],
  ] as const)('%s is axis %s, phase %s', (aspect, axis, phase) => {
    expect(activeAxisOf(aspect)).toBe(axis);
    expect(phaseOf(aspect)).toBe(phase);
    expect(isGreen(aspect)).toBe(phase === 'GREEN');
  });

  it('maps directions to axes and axes to their aspects', () => {
    expect([axisOfDirection('NORTH'), axisOfDirection('SOUTH')]).toEqual(['NS', 'NS']);
    expect([axisOfDirection('EAST'), axisOfDirection('WEST')]).toEqual(['EW', 'EW']);
    expect([greenFor('NS'), yellowFor('NS'), greenFor('EW'), yellowFor('EW')]).toEqual([
      'NS_GREEN',
      'NS_YELLOW',
      'EW_GREEN',
      'EW_YELLOW',
    ]);
  });
});

describe('classifyReportedSignals (SAF-008)', () => {
  it.each(SIGNAL_ASPECTS)('round-trips the valid aspect %s', (aspect) => {
    expect(classifyReportedSignals(signalsForAspect(aspect))).toEqual({ kind: 'VALID', aspect });
  });

  it('flags conflicting greens as a CONFLICT', () => {
    expect(
      classifyReportedSignals({ NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'GREEN', WEST: 'GREEN' }),
    ).toEqual({ kind: 'CONFLICT', activeAxes: ['NS', 'EW'] });
  });

  it('flags yellow on one axis with green on the other as a CONFLICT', () => {
    expect(
      classifyReportedSignals({ NORTH: 'YELLOW', SOUTH: 'YELLOW', EAST: 'GREEN', WEST: 'GREEN' })
        .kind,
    ).toBe('CONFLICT');
  });

  it('flags a split axis as INVALID', () => {
    expect(
      classifyReportedSignals({ NORTH: 'GREEN', SOUTH: 'RED', EAST: 'RED', WEST: 'RED' }),
    ).toEqual({ kind: 'INVALID', reason: 'NORTH is GREEN but SOUTH is RED' });
  });

  it('flags an UNKNOWN colour as INVALID', () => {
    expect(
      classifyReportedSignals({ NORTH: 'RED', SOUTH: 'RED', EAST: 'UNKNOWN', WEST: 'RED' }).kind,
    ).toBe('INVALID');
  });
});
