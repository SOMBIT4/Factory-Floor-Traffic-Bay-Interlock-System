import type { HistoryEntry } from '@/lib/api/schemas';

/*
 * The audit event types the backend records, grouped for the filter and colour-coded by
 * category. `tests/contract.test.ts` checks every type named here against the backend source.
 * A type added to the backend later is still displayed, with its raw name and a generic summary.
 */

export type AuditCategory = 'traffic' | 'signals' | 'modes' | 'faults' | 'system';

interface AuditType {
  label: string;
  category: AuditCategory;
}

export const AUDIT_TYPES: Record<string, AuditType> = {
  VEHICLE_ARRIVED: { label: 'Vehicle arrived', category: 'traffic' },
  VEHICLE_CLEARED: { label: 'Vehicle cleared', category: 'traffic' },

  GOAL_CHANGED: { label: 'Goal changed', category: 'signals' },
  GOAL_REJECTED: { label: 'Goal rejected', category: 'signals' },
  COMMAND_ISSUED: { label: 'Command issued', category: 'signals' },
  COMMAND_CONFIRMED: { label: 'Command confirmed', category: 'signals' },
  COMMAND_REJECTED: { label: 'Command rejected (NACK)', category: 'signals' },
  COMMAND_TIMED_OUT: { label: 'Command timed out', category: 'signals' },
  COMMAND_ABANDONED: { label: 'Command abandoned', category: 'signals' },

  MODE_CHANGED: { label: 'Mode changed', category: 'modes' },
  EMERGENCY_DETECTED: { label: 'Emergency detected', category: 'modes' },
  EMERGENCY_CLEARED: { label: 'Emergency cleared', category: 'modes' },
  EMERGENCY_DURING_FAULT: { label: 'Emergency held by fault', category: 'modes' },
  MANUAL_OVERRIDE_STARTED: { label: 'Manual override started', category: 'modes' },
  MANUAL_OVERRIDE_REFRESHED: { label: 'Manual override extended', category: 'modes' },
  MANUAL_OVERRIDE_ENDED: { label: 'Manual override ended', category: 'modes' },
  MANUAL_OVERRIDE_REJECTED: { label: 'Manual override refused', category: 'modes' },

  FAULT_DETECTED: { label: 'Fault detected', category: 'faults' },
  FAULT_CLEARED: { label: 'Fault cleared', category: 'faults' },
  FAULT_RESET_REJECTED: { label: 'Fault reset refused', category: 'faults' },
  REPORT_MISMATCH: { label: 'Report mismatch', category: 'faults' },
  CONTROLLER_STATUS_CHANGED: { label: 'Controller status changed', category: 'faults' },
  FEEDBACK_IGNORED: { label: 'Feedback ignored', category: 'faults' },

  JUNCTION_CREATED: { label: 'Junction created', category: 'system' },
  RECOVERY_STARTED: { label: 'Crash recovery started', category: 'system' },
};

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
  traffic: 'Traffic',
  signals: 'Signals',
  modes: 'Modes',
  faults: 'Faults & controller',
  system: 'System',
};

export const CATEGORY_STYLE: Record<AuditCategory, string> = {
  traffic: 'border-slate-200 bg-slate-50 text-slate-800',
  signals: 'border-sky-200 bg-sky-50 text-sky-900',
  modes: 'border-amber-200 bg-amber-50 text-amber-900',
  faults: 'border-red-200 bg-red-50 text-red-900',
  system: 'border-zinc-200 bg-white text-zinc-700',
};

export function auditType(eventType: string): AuditType {
  return AUDIT_TYPES[eventType] ?? { label: eventType, category: 'system' };
}

/** Types grouped by category, in display order, for the filter. */
export function groupedAuditTypes(): { category: AuditCategory; types: string[] }[] {
  return (Object.keys(CATEGORY_LABELS) as AuditCategory[]).map((category) => ({
    category,
    types: Object.keys(AUDIT_TYPES).filter((type) => AUDIT_TYPES[type]?.category === category),
  }));
}

/* ------------------------------ plain-word summaries ------------------------------------- */

const ASPECT_WORDS: Record<string, string> = {
  ALL_RED: 'all red',
  NS_GREEN: 'North–South green',
  NS_YELLOW: 'North–South yellow',
  EW_GREEN: 'East–West green',
  EW_YELLOW: 'East–West yellow',
  UNKNOWN: 'unknown',
};
const AXIS_WORDS: Record<string, string> = { NS: 'North–South', EW: 'East–West' };
const TYPE_WORDS: Record<string, string> = {
  TRUCK: 'Truck',
  FORKLIFT: 'Forklift',
  EMPLOYEE_VEHICLE: 'Employee vehicle',
  EMERGENCY: 'Emergency vehicle',
};
const REASON_WORDS: Record<string, string> = {
  INITIAL_DEMAND: 'first demand',
  SCORE_ADVANTAGE: 'score advantage',
  STARVATION: 'starvation protection',
  MAX_GREEN: 'maximum green reached',
  CURRENT_AXIS_EMPTY: 'current axis empty',
  EMERGENCY_VEHICLE: 'emergency vehicle',
  EXPIRED: 'expired',
  RESTART: 'restart',
  LATE: 'arrived after the deadline',
  STALE: 'not the pending command',
};
const FAULT_WORDS: Record<string, string> = {
  ACK_TIMEOUT: 'no acknowledgement in time',
  CONTROLLER_NACK: 'controller rejected a command',
  CONTROLLER_OFFLINE: 'controller offline',
  REPORT_MISMATCH: 'controller reported different signals',
  REPORT_CONFLICT: 'controller reported conflicting greens',
  REPORT_INVALID: 'controller reported an invalid state',
};

type Details = Record<string, unknown>;
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);
const words = (table: Record<string, string>, value: unknown) => {
  const key = str(value);
  return key === undefined ? '?' : (table[key] ?? key.toLowerCase().replaceAll('_', ' '));
};
const aspect = (value: unknown) => words(ASPECT_WORDS, value);
const seconds = (ms: unknown) =>
  num(ms) === undefined ? '' : `${String(Math.round((num(ms) as number) / 100) / 10)} s`;

function scores(details: Details): string {
  const scheduling = (details.details as Details | undefined)?.scheduling as
    Record<string, { score?: number }> | undefined;
  if (!scheduling?.NS || !scheduling.EW) return '';
  return ` (NS ${String(scheduling.NS.score ?? 0)} vs EW ${String(scheduling.EW.score ?? 0)} pts)`;
}

/** One line in operator words explaining an audit entry. */
export function summarize(entry: Pick<HistoryEntry, 'event_type' | 'details'>): string {
  const d = entry.details;
  switch (entry.event_type) {
    case 'VEHICLE_ARRIVED':
    case 'VEHICLE_CLEARED': {
      const what = `${words(TYPE_WORDS, d.vehicle_type)} ${str(d.vehicle_id) ?? ''}`.trim();
      const outcome = str(d.outcome);
      const waited = num(d.waited_ms) === undefined ? '' : ` after waiting ${seconds(d.waited_ms)}`;
      if (outcome && !['ARRIVAL_RECORDED', 'CLEARANCE_RECORDED'].includes(outcome)) {
        return `${what}: ${outcome.toLowerCase().replaceAll('_', ' ')}`;
      }
      return entry.event_type === 'VEHICLE_ARRIVED'
        ? `${what} arrived`
        : `${what} cleared${waited}`;
    }
    case 'GOAL_CHANGED':
      return `Goal ${aspect(d.from)} → ${aspect(d.to)}: ${words(REASON_WORDS, d.reason)}${scores(d)}`;
    case 'GOAL_REJECTED':
      return `Goal ${aspect(d.goal ?? d.to)} refused${str(d.reason) ? `: ${words(REASON_WORDS, d.reason)}` : ''}`;
    case 'COMMAND_ISSUED':
      return `Command sent: ${aspect(d.target)} (goal ${aspect(d.goal)})`;
    case 'COMMAND_CONFIRMED':
      return `Controller confirmed ${aspect(d.aspect)}${num(d.latency_ms) === undefined ? '' : ` in ${String(d.latency_ms)} ms`}`;
    case 'COMMAND_REJECTED':
      return `Controller rejected ${aspect(d.target)} (NACK)`;
    case 'COMMAND_TIMED_OUT':
      return `No acknowledgement for ${aspect(d.target)} within the deadline`;
    case 'COMMAND_ABANDONED':
      return `Unconfirmed ${aspect(d.target)} abandoned: ${words(REASON_WORDS, d.reason)}`;
    case 'MODE_CHANGED':
      return `Mode ${words({}, d.from)} → ${words({}, d.to)}${str(d.reason) ? `: ${words(REASON_WORDS, d.reason)}` : ''}`;
    case 'EMERGENCY_DETECTED':
      return `Emergency on ${words(AXIS_WORDS, d.axis)} (${String(num(d.count) ?? 1)} waiting)`;
    case 'EMERGENCY_CLEARED':
      return `Emergency on ${words(AXIS_WORDS, d.previous_axis)} cleared`;
    case 'EMERGENCY_DURING_FAULT':
      return `Emergency on ${words(AXIS_WORDS, d.axis)} held: ${words(FAULT_WORDS, d.fault)}`;
    case 'MANUAL_OVERRIDE_STARTED':
      return `${str(d.operator_id) ?? 'Operator'} holds ${words(AXIS_WORDS, d.axis)} green`;
    case 'MANUAL_OVERRIDE_REFRESHED':
      return `${str(d.operator_id) ?? 'Operator'} extended ${words(AXIS_WORDS, d.axis)} green`;
    case 'MANUAL_OVERRIDE_ENDED':
      return `Manual ${words(AXIS_WORDS, d.axis)} green ended: ${words(REASON_WORDS, d.reason)}`;
    case 'MANUAL_OVERRIDE_REJECTED':
      return `Manual ${words(AXIS_WORDS, d.axis)} green refused: ${words({}, d.code)}`;
    case 'FAULT_DETECTED':
      return `Fault: ${words(FAULT_WORDS, d.fault)} → fail-safe`;
    case 'FAULT_CLEARED':
      return `Fault (${words(FAULT_WORDS, d.fault)}) reset by ${str(d.requested_by) ?? 'operator'}`;
    case 'FAULT_RESET_REJECTED': {
      const unmet = Array.isArray(d.unmet) ? d.unmet.map((u) => words({}, u)).join(', ') : '';
      return `Fault reset refused${unmet ? `: not yet ${unmet}` : ''}`;
    }
    case 'REPORT_MISMATCH':
      return `Expected ${aspect(d.expected)}, controller reported ${aspect(d.reported)}`;
    case 'CONTROLLER_STATUS_CHANGED':
      return `Controller ${words({}, d.from)} → ${words({}, d.to)}`;
    case 'FEEDBACK_IGNORED':
      return `${str(d.status) ?? 'Feedback'} ignored: ${words(REASON_WORDS, d.reason)}`;
    case 'JUNCTION_CREATED':
      return `Junction "${str(d.name) ?? ''}" created in all-red, automatic mode`;
    case 'RECOVERY_STARTED':
      return `Restart: unconfirmed state discarded, resuming ${words({}, d.resume_mode)} towards ${aspect(d.resume_goal)}`;
    default:
      return entry.event_type.toLowerCase().replaceAll('_', ' ');
  }
}
