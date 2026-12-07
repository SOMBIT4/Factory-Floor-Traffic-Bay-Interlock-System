import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ControlEvent } from '../../src/domain/control/control-events.js';
import {
  createControlState,
  DEFAULT_CONTROL_POLICY,
  possiblyActiveAxes,
  type JunctionControlState,
  type PendingCommand,
} from '../../src/domain/control/junction-control-state.js';
import {
  applyControlEvent,
  type TransitionResult,
} from '../../src/domain/control/junction-state-machine.js';
import { GOAL_ASPECTS, isGreen, yellowFor } from '../../src/domain/junction/aspects.js';
import {
  DEFAULT_TIMING,
  SIGNAL_COLOURS,
  signalsForAspect,
  type JunctionTiming,
  type SignalAspect,
} from '../../src/domain/junction/junction.js';
import {
  classifyReportedSignals,
  type ReportedSignals,
} from '../../src/domain/junction/reported-signals.js';
import { clearanceHoldMs, isAllowedTransition } from '../../src/domain/safety/transition-graph.js';

/**
 * Property-based safety tests (SAF-001..003, SAF-006, SAF-007, SAF-009, SAF-010).
 * fast-check generates long random sequences of operator goals, clock jumps, correct, wrong,
 * late and malicious controller feedback, NACKs, outages and reset requests. After EVERY
 * event the safety invariants below must hold. Failures print a seed and a minimal
 * counterexample; rerun with FC_SEED=<seed>. Increase coverage with FC_NUM_RUNS=5000.
 */

const NUM_RUNS = Number(process.env.FC_NUM_RUNS ?? 300);
const SEED = process.env.FC_SEED === undefined ? undefined : Number(process.env.FC_SEED);
const T0 = 1_800_000_000_000;

type Action =
  | { kind: 'tick'; dt: number }
  | {
      kind: 'goal';
      goal: (typeof GOAL_ASPECTS)[number];
      source: 'SCHEDULER' | 'EMERGENCY' | 'MANUAL';
    }
  | { kind: 'ackPending'; dt: number; report: 'none' | 'matching' | ReportedSignals }
  | { kind: 'ackWrongId'; dt: number }
  | { kind: 'nackPending'; dt: number }
  | { kind: 'status'; status: 'ONLINE' | 'OFFLINE' }
  | { kind: 'reset' }
  | { kind: 'emergency'; axis: 'NS' | 'EW' | null }
  | { kind: 'manual'; axis: 'NS' | 'EW'; durationMs: number }
  | { kind: 'returnToAutomatic' }
  | { kind: 'restart' };

const colour = fc.constantFrom(...SIGNAL_COLOURS);
const randomSignals = fc.record({ NORTH: colour, SOUTH: colour, EAST: colour, WEST: colour });
const delay = fc.integer({ min: 0, max: 7_000 });

const action: fc.Arbitrary<Action> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('tick' as const), dt: delay }) },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('goal' as const),
      goal: fc.constantFrom(...GOAL_ASPECTS),
      source: fc.constantFrom('SCHEDULER' as const, 'EMERGENCY' as const, 'MANUAL' as const),
    }),
  },
  {
    weight: 7,
    arbitrary: fc.record({
      kind: fc.constant('ackPending' as const),
      dt: fc.integer({ min: 0, max: 3_500 }),
      report: fc.oneof(
        { weight: 6, arbitrary: fc.constant('none' as const) },
        { weight: 3, arbitrary: fc.constant('matching' as const) },
        { weight: 1, arbitrary: randomSignals },
      ),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('ackWrongId' as const), dt: delay }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('nackPending' as const), dt: delay }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('status' as const),
      status: fc.constantFrom('ONLINE' as const, 'OFFLINE' as const),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'reset' as const }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('emergency' as const),
      axis: fc.constantFrom('NS' as const, 'EW' as const, null),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('manual' as const),
      axis: fc.constantFrom('NS' as const, 'EW' as const),
      durationMs: fc.integer({ min: 10_000, max: 60_000 }),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'returnToAutomatic' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'restart' as const }) },
);

const timing: fc.Arbitrary<JunctionTiming> = fc.record({
  yellowMs: fc.integer({ min: 5_000, max: 9_000 }),
  allRedMs: fc.integer({ min: 2_000, max: 4_000 }),
  minGreenMs: fc.constant(DEFAULT_TIMING.minGreenMs),
  maxGreenMs: fc.constant(DEFAULT_TIMING.maxGreenMs),
});

interface Step {
  readonly before: JunctionControlState;
  readonly event: ControlEvent;
  readonly result: TransitionResult;
  readonly now: number;
}

/** Turns abstract actions into concrete events against the evolving state and runs them. */
function simulate(junctionTiming: JunctionTiming, actions: readonly Action[]): Step[] {
  let state = createControlState({ junctionId: 'J_PROP', timing: junctionTiming, now: T0 });
  let now = T0;
  let counter = 0;
  const steps: Step[] = [];

  for (const a of actions) {
    if ('dt' in a) now += a.dt;
    const pending = state.pendingCommand;
    let event: ControlEvent;
    switch (a.kind) {
      case 'tick':
        event = { type: 'TICK' };
        break;
      case 'goal':
        event = { type: 'GOAL_REQUESTED', goal: a.goal, source: a.source };
        break;
      case 'ackPending': {
        const reportedSignals =
          a.report === 'none'
            ? undefined
            : a.report === 'matching'
              ? pending
                ? signalsForAspect(pending.target)
                : undefined
              : a.report;
        event = {
          type: 'CONTROLLER_FEEDBACK',
          commandId: pending?.commandId ?? 'cmd-none',
          status: 'ACK',
          ...(reportedSignals ? { reportedSignals } : {}),
        };
        break;
      }
      case 'ackWrongId':
        event = { type: 'CONTROLLER_FEEDBACK', commandId: 'cmd-forged', status: 'ACK' };
        break;
      case 'nackPending':
        event = {
          type: 'CONTROLLER_FEEDBACK',
          commandId: pending?.commandId ?? 'cmd-none',
          status: 'NACK',
        };
        break;
      case 'status':
        event = { type: 'CONTROLLER_STATUS', status: a.status };
        break;
      case 'reset':
        event = { type: 'FAULT_RESET_REQUESTED', requestedBy: 'prop-test' };
        break;
      case 'emergency':
        event = { type: 'EMERGENCY_UPDATE', axis: a.axis, count: a.axis ? 1 : 0 };
        break;
      case 'manual':
        event = {
          type: 'MANUAL_GREEN_REQUESTED',
          axis: a.axis,
          durationMs: a.durationMs,
          commandId: `op-${String(counter)}`,
          operatorId: 'prop-test',
        };
        break;
      case 'returnToAutomatic':
        event = { type: 'RETURN_TO_AUTOMATIC_REQUESTED', operatorId: 'prop-test' };
        break;
      case 'restart':
        event = { type: 'RECOVERY_STARTED' };
        break;
    }
    const result = applyControlEvent(state, event, {
      now,
      nextCommandId: () => `cmd-${String(++counter)}`,
      policy: DEFAULT_CONTROL_POLICY,
    });
    steps.push({ before: state, event, result, now });
    state = result.state;
  }
  return steps;
}

function issuedCommands(result: TransitionResult): PendingCommand[] {
  return result.effects.flatMap((e) => (e.type === 'ISSUE_COMMAND' ? [e.command] : []));
}

function neverConflicting(aspect: SignalAspect): boolean {
  return classifyReportedSignals(signalsForAspect(aspect)).kind === 'VALID';
}

/** Checks every invariant for one step; throws with a description on the first violation. */
function checkStep({ before, event, result, now }: Step, confirmedHistory: ConfirmedLog): void {
  const after = result.state;
  const fail = (message: string): never => {
    throw new Error(`${message}\n event=${JSON.stringify(event)}\n after=${JSON.stringify(after)}`);
  };

  // 1. NS and EW are never non-red together: desired, actual, pending target.
  for (const aspect of [after.desiredAspect, after.pendingCommand?.target]) {
    if (aspect && !neverConflicting(aspect)) fail(`conflicting aspect ${aspect}`);
  }
  if (after.actualAspect !== 'UNKNOWN' && !neverConflicting(after.actualAspect)) {
    fail('conflicting actual aspect');
  }

  // 5. At most one command in flight: no new command while one was already pending.
  const commands = issuedCommands(result);
  if (commands.length > 1) fail('more than one command issued by one event');
  if (commands.length === 1 && after.pendingCommand?.commandId !== commands[0]?.commandId) {
    fail('issued command is not the pending command');
  }

  for (const command of commands) {
    // 2. Every issued command is an allowed edge from the confirmed actual state.
    if (command.from !== after.actualAspect) fail('command not issued from the actual state');
    if (!isAllowedTransition(command.from, command.target)) {
      fail(`forbidden transition ${command.from} -> ${command.target}`);
    }
    // 3. Clearance: the source aspect was confirmed at least its hold time ago.
    if (command.from !== 'UNKNOWN') {
      const since = after.actualSince;
      const hold = clearanceHoldMs(command.from, after.timing);
      if (since === null || now - since < hold) fail(`clearance violated (${String(hold)} ms)`);
    } else {
      // Fail-safe descent clears any possibly-active axis through its own yellow.
      const axes = possiblyActiveAxes(after);
      const [axis] = axes;
      if (axes.length === 1 && axis && command.target !== yellowFor(axis)) {
        fail('descent skipped the yellow of a possibly-active axis');
      }
      if (axes.length > 1 && command.target !== 'ALL_RED') fail('conflict descent not ALL_RED');
    }
    // 6. No green while DEGRADED, unknown, or without an ONLINE controller.
    if (isGreen(command.target)) {
      if (after.mode === 'DEGRADED') fail('green commanded while DEGRADED');
      if (before.mode === 'DEGRADED' && after.mode === 'DEGRADED') fail('green in DEGRADED');
      if (command.from === 'UNKNOWN') fail('green commanded from UNKNOWN');
      if (after.controllerStatus !== 'ONLINE') fail('green commanded without ONLINE controller');
    }
    if (after.controllerStatus === 'OFFLINE') fail('command sent to an OFFLINE controller');
  }

  // 7. DEGRADED is left only through a reset whose preconditions hold.
  if (before.mode === 'DEGRADED' && after.mode !== 'DEGRADED') {
    if (event.type !== 'FAULT_RESET_REQUESTED' && event.type !== 'RETURN_TO_AUTOMATIC_REQUESTED') {
      fail('left DEGRADED without a reset');
    }
    if (
      before.controllerStatus !== 'ONLINE' ||
      before.actualAspect !== 'ALL_RED' ||
      before.pendingCommand
    ) {
      fail('reset accepted without its preconditions');
    }
  }
  // 10. Mode consistency (ED-013, ED-014): MANUAL always has an override, EMERGENCY always
  //     an emergency axis, and while EMERGENCY no green is commanded for the other axis.
  if (after.mode === 'MANUAL' && !after.manualOverride) fail('MANUAL without an override');
  if (after.mode === 'EMERGENCY' && !after.emergencyAxis) fail('EMERGENCY without an axis');
  if (after.mode === 'EMERGENCY' && after.emergencyAxis) {
    const other = after.emergencyAxis === 'NS' ? 'EW_GREEN' : 'NS_GREEN';
    if (commands.some((command) => command.target === other)) {
      fail('green commanded for the non-emergency axis during EMERGENCY');
    }
  }
  if (after.manualOverride && after.manualOverride.expiresAt <= now) fail('expired override kept');

  // 11. Crash recovery (ED-018): nothing unconfirmed survives a restart, nothing is assumed.
  if (event.type === 'RECOVERY_STARTED') {
    if (after.actualAspect !== 'UNKNOWN') fail('actual state trusted across a restart');
    if (after.controllerStatus !== 'UNKNOWN') fail('controller status trusted across a restart');
    if (
      before.pendingCommand &&
      after.pendingCommand?.commandId === before.pendingCommand.commandId
    ) {
      fail('pending command survived a restart');
    }
    if (commands.some((command) => isGreen(command.target))) fail('green right after a restart');
    if (before.mode === 'DEGRADED' && after.mode !== 'DEGRADED') fail('restart cleared a fault');
  }

  // 8. Actual changes only on a matching ACK, or to UNKNOWN on a fault.
  if (after.actualAspect !== before.actualAspect && after.actualAspect !== 'UNKNOWN') {
    const acked =
      event.type === 'CONTROLLER_FEEDBACK' &&
      event.status === 'ACK' &&
      before.pendingCommand?.commandId === event.commandId &&
      before.pendingCommand.target === after.actualAspect;
    if (!acked) fail('actual changed without a matching ACK');
  }
  if (after.actualAspect !== 'UNKNOWN' && after.actualSince === null) {
    fail('known actual aspect without confirmation time');
  }

  // Revisions are monotonic and change exactly when the state changes.
  const changed = after !== before;
  if (after.revision !== before.revision + (changed ? 1 : 0)) fail('revision not bumped correctly');

  // 4. Confirmed history: consecutive confirmations follow the graph and the clearance holds.
  confirmedHistory.observe(before, after, now, fail);
}

/** Tracks confirmed aspects between faults (a fault breaks the chain: actual became UNKNOWN). */
class ConfirmedLog {
  private previous: { aspect: SignalAspect; at: number } | null = null;

  observe(
    before: JunctionControlState,
    after: JunctionControlState,
    now: number,
    fail: (message: string) => never,
  ): void {
    if (after.actualAspect === 'UNKNOWN') {
      this.previous = null;
      return;
    }
    if (after.actualAspect === before.actualAspect && after.actualSince === before.actualSince)
      return;
    const previous = this.previous;
    if (previous) {
      if (!isAllowedTransition(previous.aspect, after.actualAspect)) {
        fail(`confirmed sequence ${previous.aspect} -> ${after.actualAspect}`);
      }
      const hold = clearanceHoldMs(previous.aspect, after.timing);
      if (now - previous.at < hold)
        fail(`${previous.aspect} confirmed for less than ${String(hold)} ms`);
    }
    this.previous = { aspect: after.actualAspect, at: now };
  }
}

const params = { numRuns: NUM_RUNS, ...(SEED === undefined ? {} : { seed: SEED }) };

describe('safety invariants hold for any sequence of events (property-based)', () => {
  it('never violates an interlock, clearance or fail-safe rule', () => {
    fc.assert(
      fc.property(timing, fc.array(action, { minLength: 1, maxLength: 200 }), (t, actions) => {
        const log = new ConfirmedLog();
        for (const step of simulate(t, actions)) checkStep(step, log);
      }),
      params,
    );
  });

  it('is deterministic: replaying the same events gives identical states and effects', () => {
    fc.assert(
      fc.property(timing, fc.array(action, { maxLength: 100 }), (t, actions) => {
        expect(simulate(t, actions)).toEqual(simulate(t, actions));
      }),
      params,
    );
  });

  it('reaches any goal with a responsive controller (liveness)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...GOAL_ASPECTS), { minLength: 1, maxLength: 10 }),
        (goals) => {
          for (const goal of goals) {
            // Request the goal, then let a well-behaved controller ACK after 200 ms each time.
            const actions: Action[] = [{ kind: 'goal', goal, source: 'SCHEDULER' }];
            for (let i = 0; i < 8; i++) {
              actions.push(
                { kind: 'tick', dt: 10_000 },
                { kind: 'ackPending', dt: 200, report: 'none' },
              );
            }
            const steps = simulate(DEFAULT_TIMING, [
              { kind: 'tick', dt: 0 },
              { kind: 'ackPending', dt: 200, report: 'none' },
              ...actions,
            ]);
            const final = steps.at(-1)?.result.state;
            expect(final?.actualAspect).toBe(goal);
            expect(final?.mode).toBe('AUTOMATIC');
          }
        },
      ),
      params,
    );
  });

  it('exercises the interesting paths (guards against a vacuous generator)', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(timing, fc.array(action, { minLength: 50, maxLength: 200 }), (t, actions) => {
        for (const { result } of simulate(t, actions)) {
          for (const command of issuedCommands(result))
            seen.add(`${command.from}->${command.target}`);
          seen.add(result.state.mode);
          if (
            result.effects.some((e) => e.type === 'RECORD' && e.record.type === 'RECOVERY_STARTED')
          )
            seen.add('RECOVERY');
          if (result.rejection) seen.add(result.rejection.code);
        }
      }),
      { ...params, numRuns: Math.max(100, Math.floor(NUM_RUNS / 3)) },
    );

    expect([...seen]).toEqual(
      expect.arrayContaining([
        'UNKNOWN->ALL_RED',
        'ALL_RED->NS_GREEN',
        'ALL_RED->EW_GREEN',
        'NS_GREEN->NS_YELLOW',
        'EW_YELLOW->ALL_RED',
        'UNKNOWN->NS_YELLOW',
        'DEGRADED',
        'JUNCTION_DEGRADED',
        'RECOVERY_PRECONDITIONS_NOT_MET',
        'EMERGENCY',
        'MANUAL',
        'EMERGENCY_ACTIVE',
        'MANUAL_TRANSITION_IN_PROGRESS',
        'RECOVERY',
      ]),
    );
  });
});
