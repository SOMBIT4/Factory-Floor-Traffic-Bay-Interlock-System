import type { Clock } from '../../src/application/ports/clock.js';
import type { WakeupScheduler } from '../../src/composition-root.js';

/** A clock that only moves when told to. */
export class FakeClock implements Clock {
  constructor(private current = Date.now()) {}

  now(): Date {
    return new Date(this.current);
  }

  set(epochMs: number): void {
    this.current = epochMs;
  }

  get ms(): number {
    return this.current;
  }
}

interface Pending {
  readonly at: number;
  readonly seq: number;
  readonly run: () => Promise<void>;
}

/**
 * Deterministic replacement for the timer scheduler: nothing fires until the test advances
 * virtual time. `advance` fires every due wake-up and delayed task in time order, moving the
 * fake clock to each instant first, and awaits each one (including work it schedules).
 */
export class ManualScheduler implements WakeupScheduler {
  private queue: Pending[] = [];
  private seq = 0;
  private handler: (junctionId: string) => Promise<void> = () => Promise.resolve();
  private stopped = false;

  constructor(private readonly clock: FakeClock) {}

  setWakeupHandler(handler: (junctionId: string) => Promise<void>): void {
    this.handler = handler;
  }

  scheduleWakeup(junctionId: string, at: Date): void {
    if (this.stopped) return;
    this.push(at.getTime(), () => this.handler(junctionId));
  }

  runAfter(delayMs: number, task: () => Promise<void>): void {
    if (this.stopped) return;
    this.push(this.clock.ms + delayMs, task);
  }

  stop(): void {
    this.stopped = true;
    this.queue = [];
  }

  /** Moves time forward by `ms`, firing everything that becomes due on the way. */
  async advance(ms: number): Promise<void> {
    const target = this.clock.ms + ms;
    for (;;) {
      this.queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const next = this.queue[0];
      if (!next || next.at > target) break;
      this.queue.shift();
      this.clock.set(Math.max(this.clock.ms, next.at));
      await next.run();
    }
    this.clock.set(target);
  }

  /** Instants still scheduled (diagnostics). */
  pending(): number[] {
    return this.queue.map((item) => item.at).sort((a, b) => a - b);
  }

  private push(at: number, run: () => Promise<void>): void {
    this.queue.push({ at, seq: this.seq++, run });
  }
}
