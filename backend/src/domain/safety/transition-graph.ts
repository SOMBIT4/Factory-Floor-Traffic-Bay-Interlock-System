import { phaseOf } from '../junction/aspects.js';
import type { JunctionTiming, ObservedAspect, SignalAspect } from '../junction/junction.js';

/**
 * The only signal transitions the system may ever command (ED-003, SAF-002, SAF-003):
 *
 *   NS_GREEN -> NS_YELLOW -> ALL_RED -> EW_GREEN -> EW_YELLOW -> ALL_RED -> NS_GREEN ...
 *
 * From an UNKNOWN actual state only a yellow or ALL_RED may be commanded (never a green).
 * Everything not listed is forbidden: GREEN->GREEN, GREEN->ALL_RED (skipping yellow),
 * YELLOW->GREEN, cross-axis GREEN->YELLOW, and so on.
 */
const ALLOWED_EDGES: Readonly<Record<ObservedAspect, readonly SignalAspect[]>> = {
  UNKNOWN: ['ALL_RED', 'NS_YELLOW', 'EW_YELLOW'],
  ALL_RED: ['NS_GREEN', 'EW_GREEN'],
  NS_GREEN: ['NS_YELLOW'],
  NS_YELLOW: ['ALL_RED'],
  EW_GREEN: ['EW_YELLOW'],
  EW_YELLOW: ['ALL_RED'],
};

export function isAllowedTransition(from: ObservedAspect, to: SignalAspect): boolean {
  return ALLOWED_EDGES[from].includes(to);
}

export function allowedTargetsFrom(from: ObservedAspect): readonly SignalAspect[] {
  return ALLOWED_EDGES[from];
}

/**
 * Minimum time an aspect must have been *confirmed* before the next step may be commanded
 * (ED-004): yellow clearance and all-red clearance. Green has no safety hold; minimum green
 * is a scheduling policy (ED-012), not an interlock.
 */
export function clearanceHoldMs(from: ObservedAspect, timing: JunctionTiming): number {
  if (from === 'UNKNOWN') return 0;
  switch (phaseOf(from)) {
    case 'YELLOW':
      return timing.yellowMs;
    case 'ALL_RED':
      return timing.allRedMs;
    case 'GREEN':
      return 0;
  }
}
