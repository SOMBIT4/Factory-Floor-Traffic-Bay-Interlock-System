/**
 * Deterministic simulation of one junction driven by the pure state machine.
 * Usage: npm run simulate
 *
 * A virtual clock and a fake controller (ACK after 250 ms) stand in for the timers and the
 * PLC that later phases wire up. Every command, confirmation and fault is printed with its
 * time, so the clearance rules can be checked by eye:
 *   - yellow is held >= yellow_ms and all-red >= all_red_ms, counted from the ACK;
 *   - green never follows green or yellow directly;
 *   - after a fault: DEGRADED, descent through yellow to ALL_RED, greens refused until reset.
 */
import type { ControlEffect } from '../src/domain/control/control-effects.js';
import type { ControlEvent } from '../src/domain/control/control-events.js';
import {
  createControlState,
  DEFAULT_CONTROL_POLICY,
  syncStatusOf,
  type JunctionControlState,
} from '../src/domain/control/junction-control-state.js';
import { applyControlEvent } from '../src/domain/control/junction-state-machine.js';
import { DEFAULT_TIMING } from '../src/domain/junction/junction.js';

const T0 = 0;
const ACK_LATENCY_MS = 250;

interface Scheduled {
  readonly at: number;
  readonly event: ControlEvent;
  readonly note?: string;
}

class Simulation {
  private state: JunctionControlState;
  private queue: Scheduled[] = [];
  private counter = 0;
  private lastConfirmed: { aspect: string; at: number } | null = null;
  /** Commands whose ACK the fake controller should answer with NACK. */
  readonly nackTargets = new Set<string>();

  constructor(readonly title: string) {
    this.state = createControlState({
      junctionId: 'JUNCTION_SIM',
      timing: DEFAULT_TIMING,
      now: T0,
    });
    console.info(`\n=== ${title} ===`);
    console.info(
      `timing: yellow ${String(DEFAULT_TIMING.yellowMs)} ms, all-red ${String(DEFAULT_TIMING.allRedMs)} ms, ` +
        `ACK latency ${String(ACK_LATENCY_MS)} ms, ACK timeout ${String(DEFAULT_CONTROL_POLICY.ackTimeoutMs)} ms`,
    );
  }

  schedule(at: number, event: ControlEvent, note?: string): this {
    this.queue.push(note === undefined ? { at, event } : { at, event, note });
    return this;
  }

  run(until: number): JunctionControlState {
    this.schedule(T0, { type: 'TICK' });
    for (;;) {
      this.queue.sort((a, b) => a.at - b.at);
      const next = this.queue.shift();
      if (!next || next.at > until) break;
      if (next.note) log(next.at, `>> ${next.note}`);
      const result = applyControlEvent(this.state, next.event, {
        now: next.at,
        nextCommandId: () => `cmd-${String(++this.counter)}`,
        policy: DEFAULT_CONTROL_POLICY,
      });
      this.state = result.state;
      if (result.rejection)
        log(next.at, `   REJECTED ${result.rejection.code}: ${result.rejection.message}`);
      for (const effect of result.effects) this.handle(next.at, effect);
    }
    const s = this.state;
    log(
      until,
      `final: mode=${s.mode} actual=${s.actualAspect} desired=${s.desiredAspect} ` +
        `goal=${s.goal.aspect} sync=${syncStatusOf(s)} fault=${s.faultReason ?? '-'}`,
    );
    return s;
  }

  private handle(now: number, effect: ControlEffect): void {
    switch (effect.type) {
      case 'ISSUE_COMMAND': {
        const { command } = effect;
        log(now, `   COMMAND ${command.commandId}: ${command.from} -> ${command.target}`);
        const nack = this.nackTargets.delete(command.target);
        this.schedule(now + ACK_LATENCY_MS, {
          type: 'CONTROLLER_FEEDBACK',
          commandId: command.commandId,
          status: nack ? 'NACK' : 'ACK',
        });
        break;
      }
      case 'SCHEDULE_WAKEUP':
        this.schedule(effect.at, { type: 'TICK' });
        break;
      case 'RECORD': {
        const { type, details } = effect.record;
        if (type === 'COMMAND_CONFIRMED') {
          const aspect = String(details.aspect);
          const held = this.lastConfirmed
            ? ` (previous ${this.lastConfirmed.aspect} held ${seconds(now - this.lastConfirmed.at)})`
            : '';
          log(now, `   CONFIRMED ${aspect}${held}`);
          this.lastConfirmed = { aspect, at: now };
        } else if (type === 'FAULT_DETECTED') {
          log(
            now,
            `   FAULT ${String(details.fault)} -> actual UNKNOWN, possible ${JSON.stringify(details.possible_aspects)}`,
          );
          this.lastConfirmed = null;
        } else if (type !== 'COMMAND_ISSUED') {
          log(now, `   ${type} ${JSON.stringify(details)}`);
        }
        break;
      }
    }
  }
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(3)} s`;
}

function log(at: number, message: string): void {
  console.info(`t=${seconds(at - T0).padStart(9)}  ${message}`);
}

// Scenario 1: normal operation.
new Simulation('Scenario 1: start-up, NS green, switch to EW green')
  .schedule(
    1_000,
    { type: 'GOAL_REQUESTED', goal: 'NS_GREEN', source: 'SCHEDULER' },
    'scheduler requests NS_GREEN',
  )
  .schedule(
    15_000,
    { type: 'GOAL_REQUESTED', goal: 'EW_GREEN', source: 'SCHEDULER' },
    'scheduler requests EW_GREEN',
  )
  .run(40_000);

// Scenario 2: controller rejects a command while NS is green.
const faulty = new Simulation(
  'Scenario 2: NACK while leaving NS green -> DEGRADED, fail-safe, reset',
);
faulty.nackTargets.add('NS_YELLOW');
faulty
  .schedule(
    1_000,
    { type: 'GOAL_REQUESTED', goal: 'NS_GREEN', source: 'SCHEDULER' },
    'scheduler requests NS_GREEN',
  )
  .schedule(
    15_000,
    { type: 'GOAL_REQUESTED', goal: 'EW_GREEN', source: 'SCHEDULER' },
    'scheduler requests EW_GREEN (controller will NACK the yellow)',
  )
  .schedule(
    15_500,
    { type: 'GOAL_REQUESTED', goal: 'EW_GREEN', source: 'MANUAL' },
    'operator asks for EW_GREEN while degraded',
  )
  .schedule(
    16_000,
    { type: 'FAULT_RESET_REQUESTED', requestedBy: 'operator-1' },
    'operator tries a fault reset too early',
  )
  .schedule(
    30_000,
    { type: 'FAULT_RESET_REQUESTED', requestedBy: 'operator-1' },
    'operator resets after ALL_RED is confirmed',
  )
  .schedule(
    30_500,
    { type: 'GOAL_REQUESTED', goal: 'EW_GREEN', source: 'SCHEDULER' },
    'scheduler requests EW_GREEN',
  )
  .run(45_000);

// Scenario 3: controller goes silent while NS is green.
new Simulation('Scenario 3: controller OFFLINE while NS green, back ONLINE later')
  .schedule(
    1_000,
    { type: 'GOAL_REQUESTED', goal: 'NS_GREEN', source: 'SCHEDULER' },
    'scheduler requests NS_GREEN',
  )
  .schedule(10_000, { type: 'CONTROLLER_STATUS', status: 'OFFLINE' }, 'controller reports OFFLINE')
  .schedule(20_000, { type: 'CONTROLLER_STATUS', status: 'ONLINE' }, 'controller back ONLINE')
  .run(40_000);
