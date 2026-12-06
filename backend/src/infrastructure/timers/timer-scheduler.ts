import type { AppLogger } from '../../application/ports/app-logger.js';
import type { Clock } from '../../application/ports/clock.js';
import type { Scheduler } from '../../application/ports/scheduler.js';

interface JunctionTimers {
  /** Every requested wake-up instant still in the future (epoch ms). */
  readonly due: Set<number>;
  timer: NodeJS.Timeout | null;
  armedFor: number | null;
}

/**
 * In-process timers (SCH-004). One Node timer per junction, armed for the earliest requested
 * wake-up; later requests are remembered and armed in turn, so an acknowledgement deadline is
 * never lost behind a clearance wake-up. A timer that fires early (Node rounding) keeps its
 * instant and re-arms. Firing only calls the wake-up handler, which enqueues a TICK through
 * the junction executor; nothing here touches state.
 */
export class TimerScheduler implements Scheduler {
  private readonly junctions = new Map<string, JunctionTimers>();
  private readonly oneOff = new Set<NodeJS.Timeout>();
  private onWakeup: (junctionId: string) => Promise<void> = () => Promise.resolve();
  private stopped = false;

  constructor(
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  setWakeupHandler(handler: (junctionId: string) => Promise<void>): void {
    this.onWakeup = handler;
  }

  scheduleWakeup(junctionId: string, at: Date): void {
    if (this.stopped) return;
    let entry = this.junctions.get(junctionId);
    if (!entry) {
      entry = { due: new Set(), timer: null, armedFor: null };
      this.junctions.set(junctionId, entry);
    }
    entry.due.add(at.getTime());
    this.arm(junctionId, entry);
  }

  runAfter(delayMs: number, task: () => Promise<void>): void {
    if (this.stopped) return;
    const timer = setTimeout(() => {
      this.oneOff.delete(timer);
      task().catch((error: unknown) => {
        this.logger.error({ err: error }, 'scheduled task failed');
      });
    }, delayMs);
    this.oneOff.add(timer);
  }

  stop(): void {
    this.stopped = true;
    for (const entry of this.junctions.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.junctions.clear();
    for (const timer of this.oneOff) clearTimeout(timer);
    this.oneOff.clear();
  }

  /** Pending wake-up instants for a junction (diagnostics and tests). */
  pendingWakeups(junctionId: string): number[] {
    return [...(this.junctions.get(junctionId)?.due ?? [])].sort((a, b) => a - b);
  }

  private arm(junctionId: string, entry: JunctionTimers): void {
    const earliest = Math.min(...entry.due);
    if (!Number.isFinite(earliest) || entry.armedFor === earliest) return;
    if (entry.timer) clearTimeout(entry.timer);
    // +1 ms: never fire before the instant itself.
    const delay = Math.max(0, earliest - this.clock.now().getTime()) + 1;
    entry.armedFor = earliest;
    entry.timer = setTimeout(() => {
      this.fire(junctionId);
    }, delay);
  }

  private fire(junctionId: string): void {
    const entry = this.junctions.get(junctionId);
    if (!entry) return;
    entry.timer = null;
    entry.armedFor = null;
    const now = this.clock.now().getTime();
    let due = false;
    for (const instant of entry.due) {
      if (instant <= now) {
        entry.due.delete(instant);
        due = true;
      }
    }
    if (entry.due.size === 0) {
      this.junctions.delete(junctionId);
    } else {
      this.arm(junctionId, entry);
    }
    if (due) {
      this.onWakeup(junctionId).catch((error: unknown) => {
        this.logger.error({ err: error, junctionId }, 'wake-up handler failed');
      });
    }
  }
}
