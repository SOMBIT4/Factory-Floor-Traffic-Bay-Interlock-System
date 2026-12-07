import type { Axis, GoalAspect } from '../junction/aspects.js';
import type { ReportedSignals } from '../junction/reported-signals.js';
import type { GoalSource } from './junction-control-state.js';

/** Inputs to the junction state machine. All of them pass through the safety kernel. */
export type ControlEvent =
  /** Scheduler, emergency, manual or recovery asks the junction to head for an aspect. */
  | {
      readonly type: 'GOAL_REQUESTED';
      readonly goal: GoalAspect;
      readonly source: Exclude<GoalSource, 'FAIL_SAFE' | 'INITIALIZATION'>;
      readonly reason?: string;
      /** Why the goal was requested (e.g. scheduler scores); recorded in the audit details. */
      readonly details?: Readonly<Record<string, unknown>>;
    }
  /** Time has passed: advance clearance-gated steps, detect acknowledgement timeouts. */
  | { readonly type: 'TICK' }
  /** Controller response to a command. ACK means the command was executed (ED-015). */
  | {
      readonly type: 'CONTROLLER_FEEDBACK';
      readonly commandId: string;
      readonly status: 'ACK' | 'NACK';
      readonly reportedSignals?: ReportedSignals;
      readonly reason?: string;
    }
  /** Controller connectivity change. */
  | { readonly type: 'CONTROLLER_STATUS'; readonly status: 'ONLINE' | 'OFFLINE' }
  /** Operator asks to leave DEGRADED (ED-016). */
  | { readonly type: 'FAULT_RESET_REQUESTED'; readonly requestedBy: string }
  /** The oldest waiting emergency vehicle's axis changed (null: none left). ED-013. */
  | { readonly type: 'EMERGENCY_UPDATE'; readonly axis: Axis | null; readonly count: number }
  /** Operator holds an axis green for a duration (ED-014). */
  | {
      readonly type: 'MANUAL_GREEN_REQUESTED';
      readonly axis: Axis;
      readonly durationMs: number;
      readonly commandId: string;
      readonly operatorId: string;
      readonly reason?: string;
    }
  /** Operator ends manual control, cancels a suspended override, or resets a fault (ED-014). */
  | { readonly type: 'RETURN_TO_AUTOMATIC_REQUESTED'; readonly operatorId: string }
  /** The backend (re)started: nothing unconfirmed may be trusted (ED-018, REC-004). */
  | { readonly type: 'RECOVERY_STARTED' };

export type ControlEventType = ControlEvent['type'];
