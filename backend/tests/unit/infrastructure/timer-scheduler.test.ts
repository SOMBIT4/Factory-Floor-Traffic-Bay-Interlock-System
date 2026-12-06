import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TimerScheduler } from '../../../src/infrastructure/timers/timer-scheduler.js';
import { silentLogger } from '../../support/test-app.js';

const clock = { now: () => new Date() };

describe('TimerScheduler (SCH-004)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const scheduler = new TimerScheduler(clock, silentLogger);
    const fired: { junctionId: string; at: number }[] = [];
    scheduler.setWakeupHandler((junctionId) => {
      fired.push({ junctionId, at: Date.now() });
      return Promise.resolve();
    });
    return { scheduler, fired };
  }

  it('fires each requested wake-up, earliest first, and never loses a later one', async () => {
    const { scheduler, fired } = setup();
    const t0 = Date.now();

    scheduler.scheduleWakeup('J1', new Date(t0 + 3_000)); // e.g. ACK deadline
    scheduler.scheduleWakeup('J1', new Date(t0 + 2_000)); // e.g. clearance end
    await vi.advanceTimersByTimeAsync(5_000);

    expect(fired.map((f) => f.at - t0)).toEqual([2_001, 3_001]);
  });

  it('never fires before the requested instant', async () => {
    const { scheduler, fired } = setup();
    const t0 = Date.now();

    scheduler.scheduleWakeup('J1', new Date(t0 + 1_000));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fired).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fired).toHaveLength(1);
  });

  it('keeps junctions independent and collapses identical instants into one wake-up', async () => {
    const { scheduler, fired } = setup();
    const at = new Date(Date.now() + 500);

    scheduler.scheduleWakeup('J1', at);
    scheduler.scheduleWakeup('J1', at);
    scheduler.scheduleWakeup('J2', at);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(fired.map((f) => f.junctionId).sort()).toEqual(['J1', 'J2']);
  });

  it('runs one-off tasks after their delay', async () => {
    const { scheduler } = setup();
    const task = vi.fn(() => Promise.resolve());

    scheduler.runAfter(250, task);
    await vi.advanceTimersByTimeAsync(249);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledOnce();
  });

  it('cancels everything on stop and ignores later requests', async () => {
    const { scheduler, fired } = setup();
    const task = vi.fn(() => Promise.resolve());

    scheduler.scheduleWakeup('J1', new Date(Date.now() + 100));
    scheduler.runAfter(100, task);
    scheduler.stop();
    scheduler.scheduleWakeup('J1', new Date(Date.now() + 100));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(fired).toHaveLength(0);
    expect(task).not.toHaveBeenCalled();
  });
});
