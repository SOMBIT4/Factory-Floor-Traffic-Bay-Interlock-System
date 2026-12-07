import { describe, expect, it } from 'vitest';

import { oldestEmergency } from '../../../src/domain/scheduling/scheduler.js';
import { ControlHarness, issued, recordTypes } from '../../support/control-harness.js';

/** Junction resting in NS_GREEN, confirmed at T0 + 2600 ms (as in the state machine tests). */
function nsGreen(): ControlHarness {
  const h = ControlHarness.readyAtAllRed();
  h.at(1000).goal('NS_GREEN');
  h.at(2250).tick();
  h.at(2600).ack();
  return h;
}

function manual(h: ControlHarness, axis: 'NS' | 'EW', durationMs = 60_000, commandId = 'op-1') {
  return h.send({
    type: 'MANUAL_GREEN_REQUESTED',
    axis,
    durationMs,
    commandId,
    operatorId: 'operator-1',
  });
}

function emergency(h: ControlHarness, axis: 'NS' | 'EW' | null, count = axis ? 1 : 0) {
  return h.send({ type: 'EMERGENCY_UPDATE', axis, count });
}

function returnToAutomatic(h: ControlHarness) {
  return h.send({ type: 'RETURN_TO_AUTOMATIC_REQUESTED', operatorId: 'operator-1' });
}

describe('emergency preemption (ED-013, EMG-001..005)', () => {
  it('preempts a fresh green immediately (no minimum green) but keeps the full clearance', () => {
    const h = nsGreen();

    const result = h.at(3000).send({ type: 'EMERGENCY_UPDATE', axis: 'EW', count: 1 });

    expect(h.state).toMatchObject({
      mode: 'EMERGENCY',
      emergencyAxis: 'EW',
      goal: { aspect: 'EW_GREEN', source: 'EMERGENCY' },
    });
    expect(recordTypes(result)).toEqual(
      expect.arrayContaining(['EMERGENCY_DETECTED', 'MODE_CHANGED', 'GOAL_CHANGED']),
    );
    expect(issued(result)).toMatchObject([{ target: 'NS_YELLOW' }]); // only 0.4 s into NS green
    h.at(3200).ack();
    expect(issued(h.at(8199).tick())).toEqual([]); // yellow clearance still enforced
    expect(issued(h.at(8200).tick())).toMatchObject([{ target: 'ALL_RED' }]);
  });

  it('redirects a transition already in progress instead of interrupting the yellow', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3200).ack(); // NS_YELLOW confirmed

    emergency(h, 'NS'); // emergency on the axis that is just being cleared

    expect(issued(h.at(5000).tick())).toEqual([]); // yellow is never cut short
    expect(issued(h.at(8200).tick())).toMatchObject([{ target: 'ALL_RED' }]);
    h.at(8300).ack();
    expect(issued(h.at(10_300).tick())).toMatchObject([{ target: 'NS_GREEN' }]);
  });

  it('serves emergencies first-in first-out by arrival', () => {
    expect(
      oldestEmergency([
        { vehicleType: 'EMERGENCY', direction: 'EAST', arrivedAt: 2_000 },
        { vehicleType: 'TRUCK', direction: 'NORTH', arrivedAt: 500 },
        { vehicleType: 'EMERGENCY', direction: 'SOUTH', arrivedAt: 1_000 },
      ]),
    ).toEqual({ axis: 'NS', count: 2 });
    expect(oldestEmergency([{ vehicleType: 'TRUCK', direction: 'EAST', arrivedAt: 1 }])).toBeNull();
  });

  it('only flags an emergency while DEGRADED: no mode change, no green (EMG-005)', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3100).nack(); // DEGRADED

    const result = emergency(h, 'EW');

    expect(h.state.mode).toBe('DEGRADED');
    expect(h.state.goal).toMatchObject({ aspect: 'ALL_RED', source: 'FAIL_SAFE' });
    expect(recordTypes(result)).toEqual(['EMERGENCY_DURING_FAULT']);
  });

  it('serves a flagged emergency as soon as the fault is reset', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3100).nack();
    emergency(h, 'EW');
    h.at(3200).ack(); // NS_YELLOW (descent) confirmed
    h.at(8200).tick();
    h.at(8300).ack(); // ALL_RED confirmed

    const reset = returnToAutomatic(h);

    expect(reset.outcome).toBe('FAULT_RESET');
    expect(h.state).toMatchObject({
      mode: 'EMERGENCY',
      goal: { aspect: 'EW_GREEN', source: 'EMERGENCY' },
    });
  });

  it('returns to AUTOMATIC when the last emergency clears', () => {
    const h = nsGreen();
    emergency(h, 'EW');

    const result = emergency(h, null);

    expect(h.state).toMatchObject({ mode: 'AUTOMATIC', emergencyAxis: null });
    expect(recordTypes(result)).toEqual(
      expect.arrayContaining(['EMERGENCY_CLEARED', 'MODE_CHANGED']),
    );
  });
});

describe('manual override (ED-014, MAN-002..005)', () => {
  it('starts MANUAL with an expiry wake-up and drives the junction to the requested green', () => {
    const h = nsGreen();

    const result = h.at(5000).send({
      type: 'MANUAL_GREEN_REQUESTED',
      axis: 'EW',
      durationMs: 30_000,
      commandId: 'op-1',
      operatorId: 'operator-1',
      reason: 'crane lift',
    });

    expect(result.outcome).toBe('APPLIED');
    expect(h.state).toMatchObject({
      mode: 'MANUAL',
      goal: { aspect: 'EW_GREEN', source: 'MANUAL' },
      manualOverride: { axis: 'EW', commandId: 'op-1' },
    });
    expect(result.effects).toContainEqual({
      type: 'SCHEDULE_WAKEUP',
      at: h.now + 30_000,
      reason: 'MANUAL_EXPIRY',
    });
    expect(issued(result)).toMatchObject([{ target: 'NS_YELLOW' }]);
  });

  it('refreshes the expiry for the same axis', () => {
    const h = nsGreen();
    manual(h.at(5000), 'NS', 20_000);

    const again = manual(h.at(10_000), 'NS', 20_000, 'op-2');

    expect(again.outcome).toBe('REFRESHED');
    expect(h.state.manualOverride?.expiresAt).toBe(h.now + 20_000);
  });

  it('rejects the other axis while a manual transition is still in progress', () => {
    const h = nsGreen();
    manual(h.at(5000), 'EW'); // NS_YELLOW pending

    const conflict = manual(h.at(5100), 'NS', 60_000, 'op-2');

    expect(conflict.rejection).toMatchObject({ code: 'MANUAL_TRANSITION_IN_PROGRESS' });
    expect(h.state.manualOverride?.axis).toBe('EW');
  });

  it('rejects manual control during EMERGENCY and DEGRADED', () => {
    const emergencyJunction = nsGreen();
    emergency(emergencyJunction, 'EW');
    expect(manual(emergencyJunction, 'NS').rejection).toMatchObject({ code: 'EMERGENCY_ACTIVE' });

    const degraded = nsGreen();
    degraded.at(3000).goal('EW_GREEN');
    degraded.at(3100).nack();
    expect(manual(degraded, 'NS').rejection).toMatchObject({ code: 'JUNCTION_DEGRADED' });
  });

  it('expires on the first event after its deadline and returns to AUTOMATIC', () => {
    const h = nsGreen();
    manual(h.at(5000), 'NS', 10_000);

    h.at(14_999).tick();
    expect(h.state.mode).toBe('MANUAL');
    const expired = h.at(15_000).tick();

    expect(h.state).toMatchObject({ mode: 'AUTOMATIC', manualOverride: null });
    expect(recordTypes(expired)).toEqual(
      expect.arrayContaining(['MANUAL_OVERRIDE_ENDED', 'MODE_CHANGED']),
    );
  });

  it('is suspended by an emergency and resumes afterwards if not expired', () => {
    const h = nsGreen();
    manual(h.at(5000), 'NS', 120_000);
    emergency(h.at(6000), 'EW');
    expect(h.state).toMatchObject({ mode: 'EMERGENCY', manualOverride: { axis: 'NS' } });

    emergency(h.at(30_000), null);

    expect(h.state).toMatchObject({
      mode: 'MANUAL',
      goal: { aspect: 'NS_GREEN', source: 'MANUAL' },
    });
  });

  it('keeps expiring during an emergency; afterwards AUTOMATIC', () => {
    const h = nsGreen();
    manual(h.at(5000), 'NS', 10_000);
    emergency(h.at(6000), 'EW'); // NS_YELLOW issued
    h.at(6200).ack(); // confirmed, so no acknowledgement timeout follows

    h.at(20_000).tick(); // expired while the emergency is active
    expect(h.state).toMatchObject({ mode: 'EMERGENCY', manualOverride: null });
    emergency(h.at(21_000), null);

    expect(h.state.mode).toBe('AUTOMATIC');
  });

  it('is cancelled by a fault', () => {
    const h = nsGreen();
    manual(h.at(5000), 'EW');

    h.at(5100).nack();

    expect(h.state).toMatchObject({ mode: 'DEGRADED', manualOverride: null });
  });
});

describe('RETURN_TO_AUTOMATIC (ED-014, MAN-003)', () => {
  it('MANUAL -> AUTOMATIC', () => {
    const h = nsGreen();
    manual(h.at(5000), 'NS');

    expect(returnToAutomatic(h).outcome).toBe('APPLIED');
    expect(h.state).toMatchObject({ mode: 'AUTOMATIC', manualOverride: null });
  });

  it('AUTOMATIC -> no change', () => {
    const h = nsGreen();
    const before = h.state;

    const result = returnToAutomatic(h);

    expect(result.outcome).toBe('NO_CHANGE');
    expect(result.state).toBe(before);
  });

  it('EMERGENCY -> cancels the suspended override, emergency continues', () => {
    const h = nsGreen();
    manual(h.at(5000), 'NS');
    emergency(h, 'EW');

    expect(returnToAutomatic(h).outcome).toBe('OVERRIDE_CANCELLED');
    expect(h.state).toMatchObject({ mode: 'EMERGENCY', manualOverride: null });
  });

  it('DEGRADED -> refused until safe, then a fault reset', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3100).nack();

    expect(returnToAutomatic(h).rejection).toMatchObject({
      code: 'RECOVERY_PRECONDITIONS_NOT_MET',
    });
    h.at(3200).ack();
    h.at(8200).tick();
    h.at(8300).ack();
    expect(returnToAutomatic(h).outcome).toBe('FAULT_RESET');
    expect(h.state.mode).toBe('AUTOMATIC');
  });
});
