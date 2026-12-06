import type { Direction, SignalAspect } from './junction.js';

/**
 * Signal phases move whole axes (ED-001): NORTH+SOUTH form the NS axis, EAST+WEST the EW axis.
 * At most one axis may be non-red at any time.
 */
export const AXES = ['NS', 'EW'] as const;
export type Axis = (typeof AXES)[number];

export type AspectPhase = 'GREEN' | 'YELLOW' | 'ALL_RED';

/** Aspects a junction may be asked to rest in. Yellow is only ever a transition step. */
export const GOAL_ASPECTS = ['ALL_RED', 'NS_GREEN', 'EW_GREEN'] as const;
export type GoalAspect = (typeof GOAL_ASPECTS)[number];

const DIRECTION_AXIS: Readonly<Record<Direction, Axis>> = {
  NORTH: 'NS',
  SOUTH: 'NS',
  EAST: 'EW',
  WEST: 'EW',
};

export function axisOfDirection(direction: Direction): Axis {
  return DIRECTION_AXIS[direction];
}

/** The axis that is not red in this aspect, or null for ALL_RED. */
export function activeAxisOf(aspect: SignalAspect): Axis | null {
  switch (aspect) {
    case 'NS_GREEN':
    case 'NS_YELLOW':
      return 'NS';
    case 'EW_GREEN':
    case 'EW_YELLOW':
      return 'EW';
    case 'ALL_RED':
      return null;
  }
}

export function phaseOf(aspect: SignalAspect): AspectPhase {
  switch (aspect) {
    case 'NS_GREEN':
    case 'EW_GREEN':
      return 'GREEN';
    case 'NS_YELLOW':
    case 'EW_YELLOW':
      return 'YELLOW';
    case 'ALL_RED':
      return 'ALL_RED';
  }
}

export function isGreen(aspect: SignalAspect): boolean {
  return phaseOf(aspect) === 'GREEN';
}

export function greenFor(axis: Axis): 'NS_GREEN' | 'EW_GREEN' {
  return axis === 'NS' ? 'NS_GREEN' : 'EW_GREEN';
}

export function yellowFor(axis: Axis): SignalAspect {
  return axis === 'NS' ? 'NS_YELLOW' : 'EW_YELLOW';
}
