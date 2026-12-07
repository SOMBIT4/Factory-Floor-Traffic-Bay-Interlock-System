import { describe, expect, it } from 'vitest';

import { ControlHarness, issued, recordTypes } from '../../support/control-harness.js';

/** Junction resting in NS_GREEN, confirmed at T0 + 2600 ms. */
function nsGreen(): ControlHarness {
  const h = ControlHarness.readyAtAllRed();
  h.at(1000).goal('NS_GREEN');
  h.at(2250).tick();
  h.at(2600).ack();
  return h;
}

function recover(h: ControlHarness) {
  return h.send({ type: 'RECOVERY_STARTED' });
}

describe('crash recovery (ED-018, REC-004)', () => {
  it('never resumes a confirmed green blindly: descends via yellow and all-red, then resumes', () => {
    const h = nsGreen();

    const result = recover(h.at(60_000));

    expect(recordTypes(result)).toEqual(
      expect.arrayContaining(['RECOVERY_STARTED', 'COMMAND_ISSUED']),
    );
    expect(h.state).toMatchObject({
      actualAspect: 'UNKNOWN',
      controllerStatus: 'UNKNOWN',
      possibleAspects: ['NS_GREEN'],
      mode: 'AUTOMATIC',
      goal: { aspect: 'NS_GREEN' },
    });
    expect(issued(result)).toMatchObject([{ from: 'UNKNOWN', target: 'NS_YELLOW' }]);

    h.at(60_200).ack(); // NS_YELLOW confirmed: full yellow from now
    expect(issued(h.at(65_199).tick())).toEqual([]);
    expect(issued(h.at(65_200).tick())).toMatchObject([{ target: 'ALL_RED' }]);
    h.at(65_300).ack(); // ALL_RED confirmed: full all-red from now
    expect(issued(h.at(67_299).tick())).toEqual([]);
    expect(issued(h.at(67_300).tick())).toMatchObject([{ target: 'NS_GREEN' }]); // persisted goal
  });

  it('abandons a command that was unconfirmed at the crash and includes its target as possible', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN'); // NS_YELLOW pending (never acknowledged before the crash)
    const abandoned = h.pending().commandId;

    const result = recover(h.at(3500));

    expect(result.effects).toContainEqual({
      type: 'RECORD',
      record: {
        type: 'COMMAND_ABANDONED',
        details: { command_id: abandoned, target: 'NS_YELLOW', reason: 'RESTART' },
      },
    });
    expect(h.state.possibleAspects).toEqual(expect.arrayContaining(['NS_GREEN', 'NS_YELLOW']));
    expect(h.pending()).toMatchObject({ from: 'UNKNOWN', target: 'NS_YELLOW' });
    expect(h.pending().commandId).not.toBe(abandoned);
  });

  it('crash mid-yellow with ALL_RED unconfirmed: re-clears the axis through a fresh yellow', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3200).ack(); // NS_YELLOW confirmed
    h.at(8200).tick(); // ALL_RED pending

    recover(h.at(8300));

    expect(h.state.possibleAspects).toEqual(expect.arrayContaining(['NS_YELLOW', 'ALL_RED']));
    expect(h.pending().target).toBe('NS_YELLOW');
  });

  it('crash with an unconfirmed green: treats that green as possibly showing', () => {
    const h = ControlHarness.readyAtAllRed();
    h.at(1000).goal('EW_GREEN');
    h.at(2250).tick(); // EW_GREEN pending

    recover(h.at(2300));

    expect(h.state.possibleAspects).toEqual(expect.arrayContaining(['ALL_RED', 'EW_GREEN']));
    expect(h.pending().target).toBe('EW_YELLOW');
  });

  it('re-confirms ALL_RED directly when nothing could be showing a green or yellow', () => {
    const h = ControlHarness.readyAtAllRed();

    const result = recover(h.at(10_000));

    expect(issued(result)).toMatchObject([{ from: 'UNKNOWN', target: 'ALL_RED' }]);
  });

  it('keeps a DEGRADED junction degraded (fail-safe continues; still needs an operator reset)', () => {
    const h = nsGreen();
    h.at(3000).goal('EW_GREEN');
    h.at(3100).nack();

    recover(h.at(4000));

    expect(h.state).toMatchObject({
      mode: 'DEGRADED',
      goal: { aspect: 'ALL_RED', source: 'FAIL_SAFE' },
    });
    expect(h.pending().target).toBe('NS_YELLOW');
  });

  it('expires a manual override that ran out during the downtime', () => {
    const h = nsGreen();
    h.at(5000).send({
      type: 'MANUAL_GREEN_REQUESTED',
      axis: 'NS',
      durationMs: 10_000,
      commandId: 'op-1',
      operatorId: 'operator-1',
    });

    const result = recover(h.at(60_000));

    expect(h.state).toMatchObject({ mode: 'AUTOMATIC', manualOverride: null });
    expect(recordTypes(result)).toEqual(
      expect.arrayContaining(['MANUAL_OVERRIDE_ENDED', 'RECOVERY_STARTED']),
    );
  });

  it('resumes a still-valid manual override after the descent', () => {
    const h = nsGreen();
    h.at(5000).send({
      type: 'MANUAL_GREEN_REQUESTED',
      axis: 'NS',
      durationMs: 600_000,
      commandId: 'op-1',
      operatorId: 'operator-1',
    });

    recover(h.at(6000));

    expect(h.state).toMatchObject({
      mode: 'MANUAL',
      goal: { aspect: 'NS_GREEN', source: 'MANUAL' },
    });
    expect(h.pending().target).toBe('NS_YELLOW'); // still descends first
  });

  it('keeps an EMERGENCY target and serves it after the descent', () => {
    const h = nsGreen();
    h.send({ type: 'EMERGENCY_UPDATE', axis: 'EW', count: 1 });
    h.at(2800).ack(); // NS_YELLOW confirmed

    recover(h.at(3000));

    expect(h.state).toMatchObject({ mode: 'EMERGENCY', goal: { aspect: 'EW_GREEN' } });
    expect(h.pending().target).toBe('NS_YELLOW');
  });

  it('a recovery failure (no answer) falls back to DEGRADED via the normal timeout', () => {
    const h = nsGreen();
    recover(h.at(60_000));

    h.at(63_000).tick(); // no ACK for the descent command within 3 s

    expect(h.state).toMatchObject({ mode: 'DEGRADED', faultReason: 'ACK_TIMEOUT' });
  });
});
