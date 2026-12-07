import type { Instant, PendingCommand } from './junction-control-state.js';

/** Facts worth recording in the audit log; `details` explains why (AUD-006). */
export const DOMAIN_RECORD_TYPES = [
  'GOAL_CHANGED',
  'GOAL_REJECTED',
  'COMMAND_ISSUED',
  'COMMAND_CONFIRMED',
  'COMMAND_REJECTED',
  'COMMAND_TIMED_OUT',
  'COMMAND_ABANDONED',
  'FEEDBACK_IGNORED',
  'REPORT_MISMATCH',
  'FAULT_DETECTED',
  'MODE_CHANGED',
  'CONTROLLER_STATUS_CHANGED',
  'FAULT_CLEARED',
  'FAULT_RESET_REJECTED',
  'EMERGENCY_DETECTED',
  'EMERGENCY_CLEARED',
  'EMERGENCY_DURING_FAULT',
  'MANUAL_OVERRIDE_STARTED',
  'MANUAL_OVERRIDE_REFRESHED',
  'MANUAL_OVERRIDE_ENDED',
  'MANUAL_OVERRIDE_REJECTED',
  'RECOVERY_STARTED',
] as const;
export type DomainRecordType = (typeof DOMAIN_RECORD_TYPES)[number];

export interface DomainRecord {
  readonly type: DomainRecordType;
  readonly details: Readonly<Record<string, unknown>>;
}

/**
 * What the outside world must do after a transition. The state machine performs no I/O;
 * the application layer executes these after the new state is committed (ED-017).
 */
export type ControlEffect =
  /** Send this command to the signal controller. */
  | { readonly type: 'ISSUE_COMMAND'; readonly command: PendingCommand }
  /** Deliver a TICK no earlier than `at` (clearance end, acknowledgement deadline, scheduler re-check). */
  | {
      readonly type: 'SCHEDULE_WAKEUP';
      readonly at: Instant;
      readonly reason: 'CLEARANCE' | 'ACK_DEADLINE' | 'SCHEDULE' | 'MANUAL_EXPIRY';
    }
  /** Append to the audit log. */
  | { readonly type: 'RECORD'; readonly record: DomainRecord };
