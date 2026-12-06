import { AXES, greenFor, isGreen, type Axis, type GoalAspect } from '../junction/aspects.js';
import type { OperatingMode, SignalAspect } from '../junction/junction.js';
import { classifyReportedSignals, type ReportedSignals } from '../junction/reported-signals.js';
import { authorize } from '../safety/safety-kernel.js';
import type { ControlEffect, DomainRecord, DomainRecordType } from './control-effects.js';
import type { ControlEvent } from './control-events.js';
import type {
  ControlPolicy,
  GoalSource,
  Instant,
  JunctionControlState,
} from './junction-control-state.js';
import { nextStep } from './planner.js';

/** Time, identifiers and policy are supplied by the caller so the reducer stays pure. */
export interface TransitionContext {
  readonly now: Instant;
  readonly nextCommandId: () => string;
  readonly policy: ControlPolicy;
}

/** Why a requested change was refused (the application maps codes to HTTP responses). */
export interface Rejection {
  readonly code: 'JUNCTION_DEGRADED' | 'NOT_DEGRADED' | 'RECOVERY_PRECONDITIONS_NOT_MET';
  readonly message: string;
}

export interface TransitionResult {
  readonly state: JunctionControlState;
  readonly effects: readonly ControlEffect[];
  readonly rejection?: Rejection;
}

export const FAULT_CODES = [
  'ACK_TIMEOUT',
  'CONTROLLER_NACK',
  'CONTROLLER_OFFLINE',
  'REPORT_MISMATCH',
  'REPORT_CONFLICT',
  'REPORT_INVALID',
] as const;
export type FaultCode = (typeof FAULT_CODES)[number];

/** Collects state changes and effects for one event; bumps the revision once if anything changed. */
class Transition {
  private changed = false;
  readonly effects: ControlEffect[] = [];
  rejection: Rejection | undefined;

  constructor(
    public state: JunctionControlState,
    readonly context: TransitionContext,
  ) {}

  get now(): Instant {
    return this.context.now;
  }

  update(patch: Partial<JunctionControlState>): void {
    this.state = { ...this.state, ...patch };
    this.changed = true;
  }

  record(type: DomainRecordType, details: DomainRecord['details']): void {
    this.effects.push({ type: 'RECORD', record: { type, details } });
  }

  result(): TransitionResult {
    const state = this.changed ? { ...this.state, revision: this.state.revision + 1 } : this.state;
    return this.rejection === undefined
      ? { state, effects: this.effects }
      : { state, effects: this.effects, rejection: this.rejection };
  }
}

/**
 * The junction state machine: a pure reducer. Every signal change it makes is a single
 * step proposed by the planner and authorized by the safety kernel; it never reads the
 * clock, performs I/O or holds timers (SCH-003, SCH-004).
 */
export function applyControlEvent(
  state: JunctionControlState,
  event: ControlEvent,
  context: TransitionContext,
): TransitionResult {
  const t = new Transition(state, context);

  switch (event.type) {
    case 'GOAL_REQUESTED':
      requestGoal(t, event.goal, event.source, event.reason, event.details);
      break;
    case 'TICK':
      detectAckTimeout(t);
      break;
    case 'CONTROLLER_FEEDBACK':
      handleFeedback(t, event);
      break;
    case 'CONTROLLER_STATUS':
      handleControllerStatus(t, event.status);
      break;
    case 'FAULT_RESET_REQUESTED':
      handleFaultReset(t, event.requestedBy);
      break;
  }

  advance(t);
  return t.result();
}

function setGoal(
  t: Transition,
  aspect: GoalAspect,
  source: GoalSource,
  reason?: string,
  details?: Readonly<Record<string, unknown>>,
): void {
  const previous = t.state.goal;
  if (previous.aspect === aspect && previous.source === source) return;
  t.update({ goal: { aspect, source, since: t.now } });
  t.record('GOAL_CHANGED', {
    from: previous.aspect,
    to: aspect,
    source,
    ...(reason === undefined ? {} : { reason }),
    ...(details === undefined ? {} : { details }),
  });
}

function setMode(t: Transition, mode: OperatingMode, reason: string): void {
  const previous = t.state.mode;
  if (previous === mode) return;
  t.update({ mode });
  t.record('MODE_CHANGED', { from: previous, to: mode, reason });
}

function requestGoal(
  t: Transition,
  goal: GoalAspect,
  source: GoalSource,
  reason: string | undefined,
  details?: Readonly<Record<string, unknown>>,
): void {
  if (t.state.mode === 'DEGRADED' && isGreen(goal)) {
    t.rejection = {
      code: 'JUNCTION_DEGRADED',
      message: 'The junction is degraded; only ALL_RED may be requested until a fault reset',
    };
    t.record('GOAL_REJECTED', { goal, source, code: t.rejection.code });
    return;
  }
  setGoal(t, goal, source, reason, details);
}

/**
 * Enters DEGRADED / FAIL_SAFE (ED-005). The actual state becomes UNKNOWN and every aspect
 * the signals might be showing is remembered, so the descent clears any possibly-active
 * axis through its yellow before ALL_RED (ED-018). Greens stay blocked until a reset.
 */
function enterFault(
  t: Transition,
  fault: FaultCode,
  details: Readonly<Record<string, unknown>>,
  extraPossible: readonly SignalAspect[] = [],
): void {
  const { actualAspect, possibleAspects, pendingCommand } = t.state;
  const possible = new Set<SignalAspect>(
    actualAspect === 'UNKNOWN' ? possibleAspects : [actualAspect],
  );
  if (pendingCommand) possible.add(pendingCommand.target);
  for (const aspect of extraPossible) possible.add(aspect);

  t.update({
    actualAspect: 'UNKNOWN',
    actualSince: null,
    possibleAspects: [...possible],
    pendingCommand: null,
    faultReason: fault,
  });
  t.record('FAULT_DETECTED', { fault, possible_aspects: [...possible], ...details });
  setMode(t, 'DEGRADED', fault);
  setGoal(t, 'ALL_RED', 'FAIL_SAFE', fault);
}

function detectAckTimeout(t: Transition): boolean {
  const pending = t.state.pendingCommand;
  if (!pending || t.now < pending.ackDeadline) return false;
  t.record('COMMAND_TIMED_OUT', {
    command_id: pending.commandId,
    target: pending.target,
    ack_deadline: pending.ackDeadline,
  });
  enterFault(t, 'ACK_TIMEOUT', { command_id: pending.commandId });
  return true;
}

/** Axes a report shows as anything other than RED (UNKNOWN counts as possibly active). */
function axesNotRed(signals: ReportedSignals): Axis[] {
  return AXES.filter((axis) =>
    (axis === 'NS' ? [signals.NORTH, signals.SOUTH] : [signals.EAST, signals.WEST]).some(
      (colour) => colour !== 'RED',
    ),
  );
}

function handleFeedback(
  t: Transition,
  event: Extract<ControlEvent, { type: 'CONTROLLER_FEEDBACK' }>,
): void {
  // An acknowledgement at or after the deadline is late: the timeout wins (ED-015).
  const timedOut = detectAckTimeout(t);
  const pending = t.state.pendingCommand;

  if (!pending || pending.commandId !== event.commandId) {
    t.record('FEEDBACK_IGNORED', {
      command_id: event.commandId,
      status: event.status,
      reason: timedOut ? 'LATE' : 'NOT_PENDING',
    });
    return;
  }

  if (t.state.controllerStatus !== 'ONLINE') {
    // The controller answered, so it is reachable.
    t.record('CONTROLLER_STATUS_CHANGED', { from: t.state.controllerStatus, to: 'ONLINE' });
    t.update({ controllerStatus: 'ONLINE' });
  }

  if (event.status === 'NACK') {
    t.record('COMMAND_REJECTED', {
      command_id: pending.commandId,
      target: pending.target,
      ...(event.reason === undefined ? {} : { reason: event.reason }),
    });
    // Conservative: a rejected command may still have been partly applied.
    enterFault(t, 'CONTROLLER_NACK', { command_id: pending.commandId });
    return;
  }

  if (event.reportedSignals) {
    const report = classifyReportedSignals(event.reportedSignals);
    if (report.kind !== 'VALID') {
      const possible = axesNotRed(event.reportedSignals).map(greenFor);
      enterFault(
        t,
        report.kind === 'CONFLICT' ? 'REPORT_CONFLICT' : 'REPORT_INVALID',
        { command_id: pending.commandId, reported_signals: event.reportedSignals },
        possible,
      );
      return;
    }
    if (report.aspect !== pending.target) {
      t.record('REPORT_MISMATCH', {
        command_id: pending.commandId,
        expected: pending.target,
        reported: report.aspect,
      });
      enterFault(t, 'REPORT_MISMATCH', { command_id: pending.commandId }, [report.aspect]);
      return;
    }
  }

  // Confirmed: the controller executed the command. Clearance holds start now (ED-004).
  t.update({
    actualAspect: pending.target,
    actualSince: t.now,
    possibleAspects: [],
    pendingCommand: null,
  });
  t.record('COMMAND_CONFIRMED', {
    command_id: pending.commandId,
    aspect: pending.target,
    latency_ms: t.now - pending.issuedAt,
  });
}

function handleControllerStatus(t: Transition, status: 'ONLINE' | 'OFFLINE'): void {
  const previous = t.state.controllerStatus;
  if (previous === status) return;
  t.update({ controllerStatus: status });
  t.record('CONTROLLER_STATUS_CHANGED', { from: previous, to: status });

  if (status === 'OFFLINE') {
    const pending = t.state.pendingCommand;
    if (pending) {
      t.record('COMMAND_ABANDONED', {
        command_id: pending.commandId,
        reason: 'CONTROLLER_OFFLINE',
      });
    }
    enterFault(t, 'CONTROLLER_OFFLINE', {});
  }
  // Coming back ONLINE never leaves DEGRADED by itself (ED-016); it only lets the
  // fail-safe descent continue.
}

function handleFaultReset(t: Transition, requestedBy: string): void {
  const { mode, controllerStatus, actualAspect, pendingCommand } = t.state;
  if (mode !== 'DEGRADED') {
    t.rejection = { code: 'NOT_DEGRADED', message: 'The junction is not degraded' };
    return;
  }

  const unmet: string[] = [];
  if (controllerStatus !== 'ONLINE') unmet.push('CONTROLLER_ONLINE');
  if (actualAspect !== 'ALL_RED') unmet.push('ALL_RED_CONFIRMED');
  if (pendingCommand) unmet.push('NO_PENDING_COMMAND');

  if (unmet.length > 0) {
    t.rejection = {
      code: 'RECOVERY_PRECONDITIONS_NOT_MET',
      message: `Fault reset requires: ${unmet.join(', ')}`,
    };
    t.record('FAULT_RESET_REJECTED', { requested_by: requestedBy, unmet });
    return;
  }

  const fault = t.state.faultReason;
  t.update({ faultReason: null });
  t.record('FAULT_CLEARED', { requested_by: requestedBy, fault });
  setMode(t, 'AUTOMATIC', 'FAULT_RESET');
  setGoal(t, 'ALL_RED', 'RECOVERY', 'fault reset');
}

/**
 * Issues the next planned step if the kernel allows it now; otherwise asks to be woken
 * when the blocking clearance ends. Waits silently while the controller is offline.
 */
function advance(t: Transition): void {
  const step = nextStep(t.state);
  if (step === null) return;

  const decision = authorize(t.state, step, t.now);
  if (!decision.allowed) {
    if (decision.code === 'CLEARANCE_NOT_ELAPSED' && decision.earliestAt !== undefined) {
      t.effects.push({ type: 'SCHEDULE_WAKEUP', at: decision.earliestAt, reason: 'CLEARANCE' });
    }
    return;
  }

  const command = {
    commandId: t.context.nextCommandId(),
    from: t.state.actualAspect,
    target: step,
    issuedAt: t.now,
    ackDeadline: t.now + t.context.policy.ackTimeoutMs,
  };
  t.update({ pendingCommand: command, desiredAspect: step, desiredSince: t.now });
  t.effects.push({ type: 'ISSUE_COMMAND', command });
  t.effects.push({ type: 'SCHEDULE_WAKEUP', at: command.ackDeadline, reason: 'ACK_DEADLINE' });
  t.record('COMMAND_ISSUED', {
    command_id: command.commandId,
    from: command.from,
    target: step,
    goal: t.state.goal.aspect,
    goal_source: t.state.goal.source,
    ack_deadline: command.ackDeadline,
  });
}
