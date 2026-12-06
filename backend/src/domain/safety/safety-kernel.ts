import { isGreen, yellowFor } from '../junction/aspects.js';
import type { SignalAspect } from '../junction/junction.js';
import {
  possiblyActiveAxes,
  type Instant,
  type JunctionControlState,
} from '../control/junction-control-state.js';
import { clearanceHoldMs, isAllowedTransition } from './transition-graph.js';

export const DENIAL_CODES = [
  'COMMAND_IN_FLIGHT',
  'CONTROLLER_NOT_ONLINE',
  'JUNCTION_DEGRADED',
  'ACTUAL_STATE_UNKNOWN',
  'ALREADY_IN_TARGET',
  'INVALID_TRANSITION',
  'CLEARANCE_NOT_ELAPSED',
] as const;
export type DenialCode = (typeof DENIAL_CODES)[number];

export type Authorization =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly code: DenialCode;
      readonly message: string;
      /** For CLEARANCE_NOT_ELAPSED: the earliest instant the same step could be allowed. */
      readonly earliestAt?: Instant;
    };

function deny(code: DenialCode, message: string, earliestAt?: Instant): Authorization {
  return earliestAt === undefined
    ? { allowed: false, code, message }
    : { allowed: false, code, message, earliestAt };
}

/**
 * The single safety gate (ED-003, SAF-010). Every signal command - automatic, emergency,
 * manual, recovery or fail-safe - is authorized here, one step at a time, against the
 * *confirmed* actual state. The kernel is pure: same state, target and time, same answer.
 */
export function authorize(
  state: JunctionControlState,
  target: SignalAspect,
  now: Instant,
): Authorization {
  const { actualAspect: actual, actualSince } = state;

  if (state.pendingCommand) {
    return deny('COMMAND_IN_FLIGHT', 'A command is awaiting controller confirmation');
  }
  if (state.controllerStatus === 'OFFLINE') {
    return deny('CONTROLLER_NOT_ONLINE', 'The controller is offline');
  }

  if (isGreen(target)) {
    if (state.mode === 'DEGRADED') {
      return deny('JUNCTION_DEGRADED', 'No green may be shown while the junction is degraded');
    }
    if (actual === 'UNKNOWN') {
      return deny(
        'ACTUAL_STATE_UNKNOWN',
        'No green may be shown while the actual state is unknown',
      );
    }
    if (state.controllerStatus !== 'ONLINE') {
      return deny('CONTROLLER_NOT_ONLINE', 'Green requires a controller confirmed ONLINE');
    }
  }

  if (actual === target) {
    return deny('ALREADY_IN_TARGET', `The controller already shows ${target}`);
  }
  if (!isAllowedTransition(actual, target)) {
    return deny('INVALID_TRANSITION', `${actual} -> ${target} is not an allowed transition`);
  }

  if (actual === 'UNKNOWN') {
    // Fail-safe descent (ED-018): if an axis might be green or yellow, it must be cleared
    // through its own yellow; if both might be (conflicting report), go straight to ALL_RED.
    const axes = possiblyActiveAxes(state);
    const [axis] = axes;
    if (axes.length === 1 && axis !== undefined && target !== yellowFor(axis)) {
      return deny(
        'INVALID_TRANSITION',
        `The ${axis} axis may be active; it must be cleared through ${yellowFor(axis)} first`,
      );
    }
    if (axes.length > 1 && target !== 'ALL_RED') {
      return deny('INVALID_TRANSITION', 'Both axes may be active; only ALL_RED is allowed');
    }
    return { allowed: true };
  }

  const hold = clearanceHoldMs(actual, state.timing);
  if (actualSince === null) {
    // A known actual aspect always has a confirmation time; refuse rather than guess.
    return deny('ACTUAL_STATE_UNKNOWN', `${actual} has no confirmation time`);
  }
  const earliestAt = actualSince + hold;
  if (now < earliestAt) {
    return deny(
      'CLEARANCE_NOT_ELAPSED',
      `${actual} must be held for ${String(hold)} ms after confirmation`,
      earliestAt,
    );
  }

  return { allowed: true };
}
