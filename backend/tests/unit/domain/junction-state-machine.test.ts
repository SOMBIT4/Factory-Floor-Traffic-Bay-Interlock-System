import { describe, expect, it } from 'vitest';

import { syncStatusOf } from '../../../src/domain/control/junction-control-state.js';
import { signalsForAspect } from '../../../src/domain/junction/junction.js';
import { ControlHarness, issued, recordTypes, T0, wakeups } from '../../support/control-harness.js';

/** Junction resting in NS_GREEN, confirmed at T0 + 2600 ms. */
function nsGreen(): ControlHarness {
  const h = ControlHarness.readyAtAllRed();
  h.at(1000).goal('NS_GREEN');
  h.at(2250).tick(); // all-red confirmed at 250 + 2000 ms hold
  h.at(2600).ack();
  return h;
}

describe('initialisation (ED-006)', () => {
  it('commands ALL_RED first and waits for confirmation', () => {
    const h = new ControlHarness();

    const result = h.at(0).tick();

    expect(issued(result)).toEqual([
      {
        commandId: 'cmd-1',
        from: 'UNKNOWN',
        target: 'ALL_RED',
        issuedAt: T0,
        ackDeadline: T0 + 3000,
      },
    ]);
    expect(wakeups(result)).toEqual([T0 + 3000]);
    expect(h.state).toMatchObject({
      desiredAspect: 'ALL_RED',
      actualAspect: 'UNKNOWN',
      revision: 1,
    });
    expect(syncStatusOf(h.state)).toBe('AWAITING_CONFIRMATION');
  });

  it('records the confirmation time and the controller as ONLINE on ACK', () => {
    const h = new ControlHarness();
    h.at(0).tick();

    const result = h.at(250).ack();

    expect(h.state).toMatchObject({
      actualAspect: 'ALL_RED',
      actualSince: T0 + 250,
      controllerStatus: 'ONLINE',
      pendingCommand: null,
    });
    expect(syncStatusOf(h.state)).toBe('IN_SYNC');
    expect(recordTypes(result)).toEqual(['CONTROLLER_STATUS_CHANGED', 'COMMAND_CONFIRMED']);
    expect(issued(result)).toEqual([]);
  });
});

describe('normal phase changes (SAF-002, SAF-007)', () => {
  it('waits for the all-red clearance, counted from confirmation, before the first green', () => {
    const h = ControlHarness.readyAtAllRed();

    const early = h.at(1000).goal('NS_GREEN');
    expect(issued(early)).toEqual([]);
    expect(wakeups(early)).toEqual([T0 + 2250]);

    expect(issued(h.at(2249).tick())).toEqual([]);
    expect(issued(h.at(2250).tick())).toMatchObject([{ target: 'NS_GREEN', from: 'ALL_RED' }]);
  });

  it('switches NS -> EW via NS_YELLOW (>= 5 s) and ALL_RED (>= 2 s)', () => {
    const h = nsGreen();

    expect(issued(h.at(3000).goal('EW_GREEN'))).toMatchObject([{ target: 'NS_YELLOW' }]);
    h.at(3200).ack(); // yellow confirmed

    expect(issued(h.at(8199).tick())).toEqual([]);
    expect(issued(h.at(8200).tick())).toMatchObject([{ target: 'ALL_RED' }]);
    h.at(8400).ack(); // all-red confirmed

    expect(issued(h.at(10_399).tick())).toEqual([]);
    expect(issued(h.at(10_400).tick())).toMatchObject([{ target: 'EW_GREEN' }]);
    h.at(10_600).ack();

    expect(h.state).toMatchObject({ actualAspect: 'EW_GREEN', desiredAspect: 'EW_GREEN' });
  });

  it('never returns from yellow to green when the goal flips back mid-transition', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3200).ack(); // NS_YELLOW confirmed

    h.at(4000).goal('NS_GREEN');
    expect(issued(h.at(8200).tick())).toMatchObject([{ target: 'ALL_RED' }]);
    h.at(8300).ack();
    expect(issued(h.at(10_300).tick())).toMatchObject([{ target: 'NS_GREEN' }]);
  });

  it('keeps one command in flight even if the goal changes before the ACK', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN'); // NS_YELLOW pending

    expect(issued(h.at(3100).goal('ALL_RED'))).toEqual([]);
    expect(h.pending().target).toBe('NS_YELLOW');
  });
});

describe('controller feedback handling (ED-015)', () => {
  it('ignores an ACK for a command that is not pending, without changing state', () => {
    const h = nsGreen();
    const before = h.state;

    const result = h.send({ type: 'CONTROLLER_FEEDBACK', commandId: 'cmd-1', status: 'ACK' });

    expect(result.state).toBe(before);
    expect(recordTypes(result)).toEqual(['FEEDBACK_IGNORED']);
  });

  it('accepts a report that matches the commanded aspect', () => {
    const h = new ControlHarness();
    h.at(0).tick();

    h.at(200).ack(signalsForAspect('ALL_RED'));

    expect(h.state.actualAspect).toBe('ALL_RED');
  });
});

describe('faults -> DEGRADED / FAIL_SAFE (SAF-006, ED-005)', () => {
  it('times out an unconfirmed command and descends through the possibly-active yellow', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN'); // cmd NS_YELLOW, deadline 6000

    expect(issued(h.at(5999).tick())).toEqual([]);
    const result = h.at(6000).tick();

    expect(recordTypes(result)).toEqual(
      expect.arrayContaining([
        'COMMAND_TIMED_OUT',
        'FAULT_DETECTED',
        'MODE_CHANGED',
        'COMMAND_ISSUED',
      ]),
    );
    expect(h.state).toMatchObject({
      mode: 'DEGRADED',
      faultReason: 'ACK_TIMEOUT',
      actualAspect: 'UNKNOWN',
      goal: { aspect: 'ALL_RED', source: 'FAIL_SAFE' },
    });
    expect(h.state.possibleAspects).toEqual(expect.arrayContaining(['NS_GREEN', 'NS_YELLOW']));
    expect(issued(result)).toMatchObject([{ from: 'UNKNOWN', target: 'NS_YELLOW' }]);
    expect(syncStatusOf(h.state)).toBe('AWAITING_CONFIRMATION');
  });

  it('treats an ACK arriving at the deadline as late (timeout wins)', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    const late = h.pending().commandId;

    const result = h.at(6000).send({ type: 'CONTROLLER_FEEDBACK', commandId: late, status: 'ACK' });

    expect(recordTypes(result)).toEqual(
      expect.arrayContaining(['COMMAND_TIMED_OUT', 'FEEDBACK_IGNORED']),
    );
    expect(result.effects).toContainEqual({
      type: 'RECORD',
      record: {
        type: 'FEEDBACK_IGNORED',
        details: { command_id: late, status: 'ACK', reason: 'LATE' },
      },
    });
    expect(h.state.mode).toBe('DEGRADED');
  });

  it('enters DEGRADED on NACK and rejects green goals until a reset', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');

    h.at(3100).nack();
    expect(h.state).toMatchObject({ mode: 'DEGRADED', faultReason: 'CONTROLLER_NACK' });

    const rejected = h.at(3200).goal('EW_GREEN');
    expect(rejected.rejection).toMatchObject({ code: 'JUNCTION_DEGRADED' });
    expect(recordTypes(rejected)).toEqual(['GOAL_REJECTED']);
  });

  it('stops commanding while OFFLINE and resumes the descent when ONLINE, still DEGRADED', () => {
    const h = nsGreen();

    const offline = h.at(4000).send({ type: 'CONTROLLER_STATUS', status: 'OFFLINE' });
    expect(issued(offline)).toEqual([]);
    expect(h.state).toMatchObject({
      mode: 'DEGRADED',
      controllerStatus: 'OFFLINE',
      actualAspect: 'UNKNOWN',
    });

    expect(issued(h.at(20_000).tick())).toEqual([]);

    const online = h.at(30_000).send({ type: 'CONTROLLER_STATUS', status: 'ONLINE' });
    expect(issued(online)).toMatchObject([{ target: 'NS_YELLOW' }]);
    expect(h.state.mode).toBe('DEGRADED');
  });

  it('abandons a pending command when the controller goes OFFLINE', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');

    const result = h.at(3100).send({ type: 'CONTROLLER_STATUS', status: 'OFFLINE' });

    expect(recordTypes(result)).toContain('COMMAND_ABANDONED');
    expect(h.state.pendingCommand).toBeNull();
  });

  it('treats a conflicting report as a fault and goes straight to ALL_RED', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');

    const result = h.at(3100).ack({ NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'GREEN', WEST: 'GREEN' });

    expect(h.state.faultReason).toBe('REPORT_CONFLICT');
    expect(issued(result)).toMatchObject([{ from: 'UNKNOWN', target: 'ALL_RED' }]);
  });

  it('treats a report that differs from the command as a fault', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN'); // expects NS_YELLOW

    const result = h.at(3100).ack(signalsForAspect('NS_GREEN'));

    expect(recordTypes(result)).toEqual(
      expect.arrayContaining(['REPORT_MISMATCH', 'FAULT_DETECTED']),
    );
    expect(h.state.faultReason).toBe('REPORT_MISMATCH');
    expect(issued(result)).toMatchObject([{ target: 'NS_YELLOW' }]);
  });
});

describe('fault reset (ED-016)', () => {
  function degradedThenSafe(): ControlHarness {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3100).nack(); // fail-safe: NS_YELLOW issued
    h.at(3200).ack(); // NS_YELLOW confirmed
    h.at(8200).tick(); // ALL_RED issued after yellow hold
    return h;
  }

  it('rejects a reset until ALL_RED is confirmed and nothing is pending', () => {
    const h = degradedThenSafe();

    const result = h.at(8300).send({ type: 'FAULT_RESET_REQUESTED', requestedBy: 'op-1' });

    expect(result.rejection).toMatchObject({ code: 'RECOVERY_PRECONDITIONS_NOT_MET' });
    expect(result.effects).toContainEqual({
      type: 'RECORD',
      record: {
        type: 'FAULT_RESET_REJECTED',
        details: { requested_by: 'op-1', unmet: ['ALL_RED_CONFIRMED', 'NO_PENDING_COMMAND'] },
      },
    });
    expect(h.state.mode).toBe('DEGRADED');
  });

  it('resets to AUTOMATIC once safe, after which greens follow the normal clearance', () => {
    const h = degradedThenSafe();
    h.at(8400).ack(); // ALL_RED confirmed

    const reset = h.at(8500).send({ type: 'FAULT_RESET_REQUESTED', requestedBy: 'op-1' });
    expect(reset.rejection).toBeUndefined();
    expect(recordTypes(reset)).toEqual(['FAULT_CLEARED', 'MODE_CHANGED', 'GOAL_CHANGED']);
    expect(h.state).toMatchObject({ mode: 'AUTOMATIC', faultReason: null });

    expect(issued(h.at(9000).goal('EW_GREEN'))).toEqual([]);
    expect(issued(h.at(10_400).tick())).toMatchObject([{ target: 'EW_GREEN' }]);
  });

  it('does not leave DEGRADED just because the controller comes back ONLINE', () => {
    const h = nsGreen();
    h.at(4000).send({ type: 'CONTROLLER_STATUS', status: 'OFFLINE' });
    h.at(5000).send({ type: 'CONTROLLER_STATUS', status: 'ONLINE' });

    expect(h.state.mode).toBe('DEGRADED');
  });

  it('reports NOT_DEGRADED when no fault is active, changing nothing', () => {
    const h = nsGreen();
    const before = h.state;

    const result = h.send({ type: 'FAULT_RESET_REQUESTED', requestedBy: 'op-1' });

    expect(result.rejection).toMatchObject({ code: 'NOT_DEGRADED' });
    expect(result.state).toBe(before);
  });
});

describe('purity', () => {
  it('produces identical results for identical inputs', () => {
    const run = () => {
      const h = nsGreen();
      h.at(3000).goal('EW_GREEN');
      h.at(3100).nack();
      return h.state;
    };

    expect(run()).toEqual(run());
  });

  it('bumps the revision exactly once per state-changing event', () => {
    const h = ControlHarness.readyAtAllRed();
    const revision = h.state.revision;

    h.at(1000).goal('NS_GREEN'); // goal changes, no command yet
    expect(h.state.revision).toBe(revision + 1);

    h.at(1100).tick(); // still clearing: no change
    expect(h.state.revision).toBe(revision + 1);
  });

  it('does not mutate the input state', () => {
    const h = ControlHarness.readyAtAllRed();
    const snapshot = structuredClone(h.state);
    const original = h.state;

    h.at(5000).goal('NS_GREEN');

    expect(original).toEqual(snapshot);
  });
});
