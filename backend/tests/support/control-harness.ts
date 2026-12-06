import type { GoalAspect } from '../../src/domain/junction/aspects.js';
import { DEFAULT_TIMING, type JunctionTiming } from '../../src/domain/junction/junction.js';
import type { ReportedSignals } from '../../src/domain/junction/reported-signals.js';
import type { ControlEffect, DomainRecordType } from '../../src/domain/control/control-effects.js';
import type { ControlEvent } from '../../src/domain/control/control-events.js';
import {
  createControlState,
  DEFAULT_CONTROL_POLICY,
  type Instant,
  type JunctionControlState,
  type PendingCommand,
} from '../../src/domain/control/junction-control-state.js';
import {
  applyControlEvent,
  type TransitionResult,
} from '../../src/domain/control/junction-state-machine.js';

export const T0: Instant = 1_800_000_000_000;

/**
 * Drives the pure state machine with a fake clock and sequential command ids
 * (`cmd-1`, `cmd-2`, ...), so every test is deterministic.
 */
export class ControlHarness {
  state: JunctionControlState;
  now: Instant;
  last: TransitionResult | undefined;
  private counter = 0;

  constructor(timing: JunctionTiming = DEFAULT_TIMING, start: Instant = T0) {
    this.now = start;
    this.state = createControlState({ junctionId: 'J_TEST', timing, now: start });
  }

  /** Moves the fake clock to `T0 + offsetMs`. */
  at(offsetMs: number): this {
    this.now = T0 + offsetMs;
    return this;
  }

  send(event: ControlEvent): TransitionResult {
    this.last = applyControlEvent(this.state, event, {
      now: this.now,
      nextCommandId: () => `cmd-${String(++this.counter)}`,
      policy: DEFAULT_CONTROL_POLICY,
    });
    this.state = this.last.state;
    return this.last;
  }

  tick(): TransitionResult {
    return this.send({ type: 'TICK' });
  }

  goal(goal: GoalAspect, source: 'SCHEDULER' | 'EMERGENCY' | 'MANUAL' = 'SCHEDULER') {
    return this.send({ type: 'GOAL_REQUESTED', goal, source });
  }

  pending(): PendingCommand {
    const pending = this.state.pendingCommand;
    if (!pending) throw new Error('No pending command');
    return pending;
  }

  ack(reportedSignals?: ReportedSignals): TransitionResult {
    return this.send({
      type: 'CONTROLLER_FEEDBACK',
      commandId: this.pending().commandId,
      status: 'ACK',
      ...(reportedSignals ? { reportedSignals } : {}),
    });
  }

  nack(): TransitionResult {
    return this.send({
      type: 'CONTROLLER_FEEDBACK',
      commandId: this.pending().commandId,
      status: 'NACK',
      reason: 'test',
    });
  }

  /** Fresh junction -> ALL_RED confirmed at T0 + 250 ms (controller ONLINE). */
  static readyAtAllRed(timing?: JunctionTiming): ControlHarness {
    const h = new ControlHarness(timing);
    h.at(0).tick();
    h.at(250).ack();
    return h;
  }
}

export function issued(result: TransitionResult | undefined): PendingCommand[] {
  return (result?.effects ?? []).flatMap((effect: ControlEffect) =>
    effect.type === 'ISSUE_COMMAND' ? [effect.command] : [],
  );
}

export function recordTypes(result: TransitionResult | undefined): DomainRecordType[] {
  return (result?.effects ?? []).flatMap((effect: ControlEffect) =>
    effect.type === 'RECORD' ? [effect.record.type] : [],
  );
}

export function wakeups(result: TransitionResult | undefined): Instant[] {
  return (result?.effects ?? []).flatMap((effect: ControlEffect) =>
    effect.type === 'SCHEDULE_WAKEUP' ? [effect.at] : [],
  );
}
