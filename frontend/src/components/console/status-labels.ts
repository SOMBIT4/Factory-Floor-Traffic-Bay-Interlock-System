import type { BadgeTone } from '@/components/ui/primitives';
import type {
  Axis,
  ControllerStatus,
  Direction,
  GoalSource,
  ObservedAspect,
  OperatingMode,
  SignalColour,
  SyncStatus,
} from '@/lib/api/schemas';

/** Text plus tone for every status, so meaning never depends on colour alone. */
interface StatusLabel {
  label: string;
  tone: BadgeTone;
  hint: string;
}

export const MODE_LABELS: Record<OperatingMode, StatusLabel> = {
  AUTOMATIC: { label: 'Automatic', tone: 'ok', hint: 'Scheduler decides from queues' },
  MANUAL: { label: 'Manual', tone: 'info', hint: 'Operator override active' },
  EMERGENCY: { label: 'Emergency', tone: 'warn', hint: 'Serving an emergency vehicle' },
  DEGRADED: { label: 'Degraded', tone: 'danger', hint: 'Fault: fail-safe, operator reset needed' },
};

export const CONTROLLER_LABELS: Record<ControllerStatus, StatusLabel> = {
  ONLINE: { label: 'Online', tone: 'ok', hint: 'Controller is answering' },
  OFFLINE: { label: 'Offline', tone: 'danger', hint: 'Controller unreachable' },
  UNKNOWN: { label: 'Unknown', tone: 'warn', hint: 'Waiting for the controller to answer' },
};

export const SYNC_LABELS: Record<SyncStatus, StatusLabel> = {
  IN_SYNC: { label: 'In sync', tone: 'ok', hint: 'Signals confirmed as commanded' },
  AWAITING_CONFIRMATION: {
    label: 'Awaiting confirmation',
    tone: 'info',
    hint: 'A command was sent and is not yet acknowledged',
  },
  DIVERGED: { label: 'Diverged', tone: 'danger', hint: 'Signals differ from the command' },
  UNKNOWN: { label: 'Unknown', tone: 'warn', hint: 'Actual signals not confirmed' },
};

export const ASPECT_LABELS: Record<ObservedAspect, string> = {
  ALL_RED: 'All red',
  NS_GREEN: 'North–South green',
  NS_YELLOW: 'North–South yellow',
  EW_GREEN: 'East–West green',
  EW_YELLOW: 'East–West yellow',
  UNKNOWN: 'Unknown',
};

export const COLOUR_LABELS: Record<SignalColour, string> = {
  RED: 'Red',
  YELLOW: 'Yellow',
  GREEN: 'Green',
  UNKNOWN: 'Unknown',
};

export const DIRECTION_LABELS: Record<Direction, string> = {
  NORTH: 'North',
  SOUTH: 'South',
  EAST: 'East',
  WEST: 'West',
};

export const AXIS_LABELS: Record<Axis, string> = { NS: 'North–South', EW: 'East–West' };

export const GOAL_SOURCE_LABELS: Record<GoalSource, string> = {
  INITIALIZATION: 'initial state',
  SCHEDULER: 'scheduler',
  EMERGENCY: 'emergency preemption',
  MANUAL: 'manual override',
  RECOVERY: 'crash recovery',
  FAIL_SAFE: 'fail-safe',
};

/** Fault reasons the backend reports (open set: unknown codes are shown as sent). */
const FAULT_LABELS: Record<string, string> = {
  ACK_TIMEOUT: 'The controller did not acknowledge a command in time',
  CONTROLLER_NACK: 'The controller rejected a command (NACK)',
  CONTROLLER_OFFLINE: 'The controller went offline',
  REPORT_MISMATCH: 'The controller reported different signals than commanded',
  REPORT_CONFLICT: 'The controller reported conflicting greens',
  REPORT_INVALID: 'The controller reported an invalid signal state',
};

export function faultLabel(reason: string | null): string {
  if (!reason) return 'Fault detected';
  return FAULT_LABELS[reason] ?? reason;
}

/** Backend outcomes in operator words. */
export const OUTCOME_LABELS: Record<string, string> = {
  ARRIVAL_RECORDED: 'Arrival recorded',
  CLEARANCE_RECORDED: 'Vehicle cleared',
  CLEARED_WITHOUT_ARRIVAL: 'Cleared (no arrival was on record)',
  ALREADY_ACTIVE: 'Already waiting — nothing changed',
  ALREADY_CLEARED: 'Already cleared — nothing changed',
  IGNORED_STALE: 'Older than the last event for this vehicle — ignored',
  APPLIED: 'Applied',
  REFRESHED: 'Override extended',
  NO_CHANGE: 'Already in automatic mode — nothing changed',
  FAULT_RESET: 'Fault reset — back to automatic',
  OVERRIDE_CANCELLED: 'Suspended manual override cancelled',
  DUPLICATE: 'Already received — counted once',
  IGNORED_LATE: 'Too late: the command had already timed out (fail-safe)',
  SCHEDULED: 'Scheduled with the requested delay',
};

/** Refusals (409 and similar) the operator can act on, in plain words. */
const REFUSAL_LABELS: Record<string, string> = {
  EMERGENCY_ACTIVE:
    'An emergency vehicle has priority; manual control is refused until it has cleared.',
  JUNCTION_DEGRADED:
    'The junction is in fail-safe. Reset the fault first (controller online, all-red confirmed).',
  MANUAL_TRANSITION_IN_PROGRESS:
    'A manual change to the other axis is still under way; try again when it has finished.',
  RECOVERY_PRECONDITIONS_NOT_MET:
    'Fault reset refused: the controller must be online, all-red confirmed and nothing pending.',
  VEHICLE_STATE_CONFLICT: 'This vehicle is already waiting on a different approach.',
  EVENT_ID_CONFLICT: 'This event id was already used with different content.',
  UNKNOWN_COMMAND: 'The controller command is not known (already resolved or never issued).',
  COMMAND_JUNCTION_MISMATCH: 'That command belongs to a different junction.',
  SERVICE_BUSY: 'The junction is busy; try again in a moment.',
};

export function refusalLabel(code: string, fallback: string): string {
  return REFUSAL_LABELS[code] ?? fallback;
}
