import { describe, expect, it } from 'vitest';

import type { ControllerFeedback } from '../../../src/application/control/junction-control-service.js';
import { signalsForAspect } from '../../../src/domain/junction/junction.js';
import { SimulatedSignalController } from '../../../src/infrastructure/controller-adapter/simulated-controller.js';
import { FakeClock, ManualScheduler } from '../../support/fake-time.js';
import { silentLogger } from '../../support/test-app.js';

function setup() {
  const clock = new FakeClock(1_800_000_000_000);
  const scheduler = new ManualScheduler(clock);
  const simulator = new SimulatedSignalController(scheduler, clock, silentLogger);
  const feedback: ControllerFeedback[] = [];
  simulator.setFeedbackHandler((item) => {
    feedback.push(item);
    return Promise.resolve();
  });
  const command = (commandId: string, target: 'ALL_RED' | 'NS_GREEN' = 'NS_GREEN') => ({
    commandId,
    junctionId: 'J1',
    target,
    issuedAt: clock.now(),
    ackDeadline: new Date(clock.ms + 3_000),
  });
  return { clock, scheduler, simulator, feedback, command };
}

describe('SimulatedSignalController (CTL-010)', () => {
  it('AUTO_ACK: answers ACK with the executed signals after the latency', async () => {
    const { scheduler, simulator, feedback, command } = setup();

    await simulator.send(command('c1'));
    await scheduler.advance(249);
    expect(feedback).toHaveLength(0);
    await scheduler.advance(1);

    expect(feedback).toEqual([
      {
        junctionId: 'J1',
        commandId: 'c1',
        status: 'ACK',
        reportedSignals: signalsForAspect('NS_GREEN'),
      },
    ]);
    expect(simulator.view('J1').displayedAspect).toBe('NS_GREEN');
  });

  it('MANUAL_ACK: leaves commands unanswered', async () => {
    const { scheduler, simulator, feedback, command } = setup();
    await simulator.configure('J1', { mode: 'MANUAL_ACK' });

    await simulator.send(command('c1'));
    await scheduler.advance(10_000);

    expect(feedback).toHaveLength(0);
    expect(simulator.view('J1').recentCommands[0]?.response).toBe('AWAITING_MANUAL_ACK');
  });

  it('next_response applies to exactly one command (NACK, then back to ACK)', async () => {
    const { scheduler, simulator, feedback, command } = setup();
    await simulator.configure('J1', { nextResponse: 'NACK' });

    await simulator.send(command('c1'));
    await simulator.send(command('c2'));
    await scheduler.advance(250);

    expect(feedback.map((f) => `${f.commandId ?? ''}:${f.status}`)).toEqual(['c1:NACK', 'c2:ACK']);
    expect(simulator.view('J1').settings.nextResponse).toBeNull();
  });

  it('NO_RESPONSE stays silent; MISREPORT reports a different aspect', async () => {
    const { scheduler, simulator, feedback, command } = setup();

    await simulator.configure('J1', { nextResponse: 'NO_RESPONSE' });
    await simulator.send(command('c1'));
    await simulator.configure('J1', { nextResponse: 'MISREPORT' });
    await simulator.send(command('c2', 'ALL_RED'));
    await scheduler.advance(250);

    expect(feedback).toHaveLength(1);
    expect(feedback[0]).toMatchObject({ commandId: 'c2', status: 'ACK' });
    expect(feedback[0]?.reportedSignals).not.toEqual(signalsForAspect('ALL_RED'));
  });

  it('going offline reports OFFLINE and stops receiving; back online reports ONLINE', async () => {
    const { scheduler, simulator, feedback, command } = setup();

    await simulator.configure('J1', { online: false });
    await simulator.send(command('c1'));
    await scheduler.advance(1_000);
    await simulator.configure('J1', { online: true });

    expect(feedback.map((f) => f.status)).toEqual(['OFFLINE', 'ONLINE']);
    expect(simulator.view('J1').recentCommands[0]?.response).toBe('NOT_RECEIVED_OFFLINE');
  });
});
