import { AXES, type Axis } from './aspects.js';
import type { Direction, SignalAspect, SignalColour } from './junction.js';

/** Per-direction colours as reported by a signal controller (untrusted input). */
export type ReportedSignals = Readonly<Record<Direction, SignalColour>>;

export type ReportClassification =
  | { readonly kind: 'VALID'; readonly aspect: SignalAspect }
  /** Both axes show a non-red colour: a potential collision. */
  | { readonly kind: 'CONFLICT'; readonly activeAxes: readonly Axis[] }
  /** Not a state the interlock can produce (UNKNOWN colour, split axis). */
  | { readonly kind: 'INVALID'; readonly reason: string };

const AXIS_DIRECTIONS: Readonly<Record<Axis, readonly [Direction, Direction]>> = {
  NS: ['NORTH', 'SOUTH'],
  EW: ['EAST', 'WEST'],
};

/**
 * Validates what a controller says it is showing before the backend believes it (SAF-008).
 * Only the five aspects of ED-002 are valid; anything else must be treated as a fault.
 */
export function classifyReportedSignals(signals: ReportedSignals): ReportClassification {
  const axisColour = new Map<Axis, SignalColour>();

  for (const axis of AXES) {
    const [first, second] = AXIS_DIRECTIONS[axis];
    const a = signals[first];
    const b = signals[second];
    if (a === 'UNKNOWN' || b === 'UNKNOWN') {
      return { kind: 'INVALID', reason: `${axis} axis reports an UNKNOWN colour` };
    }
    if (a !== b) {
      return { kind: 'INVALID', reason: `${first} is ${a} but ${second} is ${b}` };
    }
    axisColour.set(axis, a);
  }

  const active = AXES.filter((axis) => axisColour.get(axis) !== 'RED');
  if (active.length > 1) {
    return { kind: 'CONFLICT', activeAxes: active };
  }

  const [axis] = active;
  if (axis === undefined) {
    return { kind: 'VALID', aspect: 'ALL_RED' };
  }
  const colour = axisColour.get(axis);
  return { kind: 'VALID', aspect: `${axis}_${colour === 'GREEN' ? 'GREEN' : 'YELLOW'}` };
}
