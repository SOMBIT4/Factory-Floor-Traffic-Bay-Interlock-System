import type { ControlEvent } from '../../domain/control/control-events.js';
import type { ControlPolicy, PendingCommand } from '../../domain/control/junction-control-state.js';
import {
  applyControlEvent,
  type TransitionResult,
} from '../../domain/control/junction-state-machine.js';
import type { ReportedSignals } from '../../domain/junction/reported-signals.js';
import { decideGoal } from '../../domain/scheduling/scheduler.js';
import { forEachWithConcurrency } from './bounded-concurrency.js';
import {
  CommandJunctionMismatchError,
  JunctionNotFoundError,
  UnknownCommandError,
} from '../errors.js';
import type { AppLogger } from '../ports/app-logger.js';
import type { Clock } from '../ports/clock.js';
import type {
  ChangeContext,
  CommandRecord,
  ControlRepository,
  ControlTransaction,
} from '../ports/control-repository.js';
import type { IdGenerator } from '../ports/id-generator.js';
import type { JunctionExecutor } from '../ports/junction-executor.js';
import type { Scheduler } from '../ports/scheduler.js';
import type { SignalController } from '../ports/signal-controller.js';

/**
 * Background work (startup ticks, sweep) runs at most this many transactions at once, so live
 * requests and controller ACKs always find a free pooled connection (pool default: 10).
 */
const BACKGROUND_CONCURRENCY = 3;

export interface ControllerFeedback {
  readonly junctionId: string;
  readonly status: 'ACK' | 'NACK' | 'ONLINE' | 'OFFLINE';
  readonly commandId?: string | undefined;
  readonly reportedSignals?: ReportedSignals | undefined;
  readonly reason?: string | undefined;
  /** Apply the feedback this much later (CTL-005 delayed ACK). */
  readonly delayMs?: number | undefined;
}

export type FeedbackResult = 'APPLIED' | 'DUPLICATE' | 'IGNORED_LATE' | 'IGNORED_STALE';

export type FeedbackOutcome =
  { readonly result: FeedbackResult } | { readonly result: 'SCHEDULED'; readonly applyAt: Date };

export interface ControlServiceDependencies {
  readonly repository: ControlRepository;
  readonly executor: JunctionExecutor;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly scheduler: Scheduler;
  readonly controller: SignalController;
  readonly policy: ControlPolicy;
  readonly logger: AppLogger;
}

interface TaskOutcome<T> {
  readonly value: T;
  readonly result: TransitionResult | null;
}

/**
 * Runs the pure junction state machine against persisted state (Phase 5 wiring of Phase 3).
 *
 * Every input - controller feedback, timer ticks, (later) scheduler, emergency and operator
 * goals - is applied the same way:
 *   1. inside the junction's serial executor (ED-017, CON-004);
 *   2. in ONE transaction: load state, run the reducer, save state + commands + audit;
 *   3. only after commit: send new commands to the controller (outbox, CON-005) and arm timers.
 */
export class JunctionControlService {
  constructor(private readonly deps: ControlServiceDependencies) {}

  /** Applies one event to one junction. Throws JunctionNotFoundError for an unknown junction. */
  async apply(
    junctionId: string,
    event: ControlEvent,
    context: ChangeContext,
  ): Promise<TransitionResult> {
    return this.run(junctionId, async (tx) => {
      const result = await this.transition(tx, junctionId, event, context);
      return { value: result, result };
    });
  }

  /**
   * Controller feedback (ED-015). The command must exist and belong to the junction. Only the
   * PENDING command can change state; feedback for an older command is audited and ignored.
   */
  async handleFeedback(
    feedback: ControllerFeedback,
    context: ChangeContext,
  ): Promise<FeedbackOutcome> {
    if (feedback.delayMs !== undefined && feedback.delayMs > 0) {
      // Validate now so the caller learns about unknown commands immediately.
      if (feedback.commandId !== undefined) {
        const command = await this.deps.repository.inTransaction((tx) =>
          tx.findCommand(feedback.commandId ?? ''),
        );
        this.assertCommandBelongs(command, feedback);
      }
      const applyAt = new Date(this.deps.clock.now().getTime() + feedback.delayMs);
      this.deps.scheduler.runAfter(feedback.delayMs, async () => {
        try {
          await this.handleFeedback({ ...feedback, delayMs: undefined }, context);
        } catch (error) {
          this.deps.logger.error({ err: error, feedback }, 'delayed controller feedback failed');
        }
      });
      return { result: 'SCHEDULED', applyAt };
    }

    if (feedback.status === 'ONLINE' || feedback.status === 'OFFLINE') {
      await this.apply(
        feedback.junctionId,
        { type: 'CONTROLLER_STATUS', status: feedback.status },
        context,
      );
      return { result: 'APPLIED' };
    }

    const commandId = feedback.commandId ?? '';
    const status = feedback.status;
    const result = await this.run(feedback.junctionId, async (tx) => {
      const command = await tx.findCommand(commandId);
      this.assertCommandBelongs(command, feedback);
      const known = command as CommandRecord;

      if (known.status === 'PENDING') {
        const transition = await this.transition(
          tx,
          feedback.junctionId,
          {
            type: 'CONTROLLER_FEEDBACK',
            commandId,
            status,
            ...(feedback.reportedSignals ? { reportedSignals: feedback.reportedSignals } : {}),
            ...(feedback.reason === undefined ? {} : { reason: feedback.reason }),
          },
          context,
        );
        const late = transition.effects.some(
          (effect) =>
            effect.type === 'RECORD' &&
            effect.record.type === 'FEEDBACK_IGNORED' &&
            effect.record.details.reason === 'LATE',
        );
        return { value: late ? 'IGNORED_LATE' : 'APPLIED', result: transition } as const;
      }

      const duplicate =
        (known.status === 'CONFIRMED' && status === 'ACK') ||
        (known.status === 'NACKED' && status === 'NACK');
      if (duplicate) return { value: 'DUPLICATE', result: null } as const;

      // Late (after its timeout) or stale (superseded/abandoned): audited only, never applied.
      const outcome: FeedbackResult =
        known.status === 'TIMED_OUT' ? 'IGNORED_LATE' : 'IGNORED_STALE';
      const state = await tx.load(feedback.junctionId);
      await tx.appendAudit(
        feedback.junctionId,
        {
          type: 'FEEDBACK_IGNORED',
          details: {
            command_id: commandId,
            status,
            reason: outcome === 'IGNORED_LATE' ? 'LATE' : 'STALE',
            command_status: known.status,
          },
        },
        state?.mode ?? 'AUTOMATIC',
        context,
      );
      return { value: outcome, result: null } as const;
    });
    return { result };
  }

  /** On startup: one TICK per junction issues initial commands and detects overdue ones. */
  async tickAll(): Promise<void> {
    const junctionIds = await this.deps.repository.listJunctionIds();
    await forEachWithConcurrency(junctionIds, BACKGROUND_CONCURRENCY, (id) => this.tickSafely(id));
  }

  /**
   * Safety net, run periodically: re-sends PENDING commands that were committed but never
   * dispatched (crash or adapter failure after commit) and ticks junctions whose
   * acknowledgement deadline passed without a timer firing. `scope` limits the sweep to some
   * junctions (tests share one database across parallel files); production sweeps everything.
   */
  async sweep(scope?: { junctionIds: readonly string[] }): Promise<void> {
    const inScope = (junctionId: string) => !scope || scope.junctionIds.includes(junctionId);
    // Grace period: commands committed in the last 2 s are still being dispatched normally.
    const undispatched = await this.deps.repository.findUndispatched(
      new Date(this.deps.clock.now().getTime() - 2_000),
    );
    await forEachWithConcurrency(
      undispatched.filter((command) => inScope(command.junctionId)),
      BACKGROUND_CONCURRENCY,
      (command) => this.dispatch(command),
    );
    const overdue = await this.deps.repository.findOverdueJunctions(this.deps.clock.now());
    await forEachWithConcurrency(overdue.filter(inScope), BACKGROUND_CONCURRENCY, (id) =>
      this.tickSafely(id),
    );
  }

  async tick(junctionId: string): Promise<void> {
    await this.apply(junctionId, { type: 'TICK' }, { actor: 'timer' });
  }

  private async tickSafely(junctionId: string): Promise<void> {
    try {
      await this.tick(junctionId);
    } catch (error) {
      this.deps.logger.error({ err: error, junctionId }, 'junction tick failed');
    }
  }

  private assertCommandBelongs(command: CommandRecord | null, feedback: ControllerFeedback): void {
    const commandId = feedback.commandId ?? '';
    if (!command) throw new UnknownCommandError(commandId);
    if (command.junctionId !== feedback.junctionId) {
      throw new CommandJunctionMismatchError(commandId, feedback.junctionId);
    }
  }

  private async transition(
    tx: ControlTransaction,
    junctionId: string,
    event: ControlEvent,
    context: ChangeContext,
  ): Promise<TransitionResult> {
    const state = await tx.load(junctionId);
    if (!state) throw new JunctionNotFoundError(junctionId);
    const now = this.deps.clock.now();
    const transitionContext = {
      now: now.getTime(),
      nextCommandId: () => this.deps.ids.next(),
      policy: this.deps.policy,
    };
    const result = applyControlEvent(state, event, transitionContext);
    await tx.save(state, result, context, now);

    // Scheduling (ED-012) runs on every input, in the same transaction, on the new state.
    // It only proposes a goal; the goal goes through the same state machine and kernel.
    const settled =
      result.state.mode === 'AUTOMATIC' &&
      !result.state.pendingCommand &&
      result.state.actualAspect === result.state.goal.aspect;
    if (!settled) return result;

    const vehicles = await tx.loadWaitingVehicles(junctionId);
    const decision = decideGoal(result.state, vehicles, now.getTime());
    if (decision.kind === 'HOLD' && decision.recheckAt !== null) {
      return {
        ...result,
        effects: [
          ...result.effects,
          { type: 'SCHEDULE_WAKEUP', at: decision.recheckAt, reason: 'SCHEDULE' },
        ],
      };
    }
    if (decision.kind !== 'SWITCH') return result;

    const scheduled = applyControlEvent(
      result.state,
      {
        type: 'GOAL_REQUESTED',
        goal: decision.goal,
        source: 'SCHEDULER',
        reason: decision.reason,
        details: decision.details,
      },
      transitionContext,
    );
    await tx.save(
      result.state,
      scheduled,
      { actor: 'scheduler', requestId: context.requestId },
      now,
    );
    return {
      state: scheduled.state,
      effects: [...result.effects, ...scheduled.effects],
      ...(result.rejection ? { rejection: result.rejection } : {}),
    };
  }

  private async run<T>(
    junctionId: string,
    work: (tx: ControlTransaction) => Promise<TaskOutcome<T>>,
  ): Promise<T> {
    const outcome = await this.deps.executor.run(junctionId, () =>
      this.deps.repository.inTransaction(work),
    );
    if (outcome.result) this.afterCommit(junctionId, outcome.result);
    return outcome.value;
  }

  /** Side effects that must only happen once the new state is durable. */
  private afterCommit(junctionId: string, result: TransitionResult): void {
    for (const effect of result.effects) {
      if (effect.type === 'ISSUE_COMMAND') {
        void this.dispatch(toRecord(junctionId, effect.command));
      } else if (effect.type === 'SCHEDULE_WAKEUP') {
        this.deps.scheduler.scheduleWakeup(junctionId, new Date(effect.at));
      }
    }
  }

  private async dispatch(command: CommandRecord): Promise<void> {
    try {
      await this.deps.controller.send({
        commandId: command.commandId,
        junctionId: command.junctionId,
        target: command.targetAspect,
        issuedAt: command.issuedAt,
        ackDeadline: command.ackDeadline,
      });
      await this.deps.repository.markDispatched(command.commandId, this.deps.clock.now());
    } catch (error) {
      // The command stays undispatched; the sweep retries it, and the ACK timeout makes the
      // junction fail safe if the controller never receives it.
      this.deps.logger.warn(
        { err: error, commandId: command.commandId, junctionId: command.junctionId },
        'command dispatch failed; will retry',
      );
    }
  }
}

function toRecord(junctionId: string, command: PendingCommand): CommandRecord {
  return {
    commandId: command.commandId,
    junctionId,
    fromAspect: command.from,
    targetAspect: command.target,
    status: 'PENDING',
    issuedAt: new Date(command.issuedAt),
    ackDeadline: new Date(command.ackDeadline),
    resolvedAt: null,
    dispatchedAt: null,
  };
}
