import { ServiceBusyError } from '../../application/errors.js';
import type { JunctionExecutor } from '../../application/ports/junction-executor.js';

interface Lane {
  /** Settles when every task queued so far for this junction has finished. */
  tail: Promise<void>;
  /** Tasks queued or running. */
  size: number;
}

export const DEFAULT_MAX_QUEUED_PER_JUNCTION = 1_000;

/**
 * Per-junction FIFO serial executor (ED-017). Each junction has a promise chain; a task starts
 * only after the previous task for the same junction has settled (successfully or not), so
 * one failure never blocks the junction. Different junctions have independent chains and run
 * in parallel. Idle lanes are removed, so memory does not grow with the number of junctions.
 *
 * In-process by design: correct for the single backend instance this system targets. Several
 * instances would need per-junction leadership (e.g. advisory locks); see README section 1.
 */
export class InProcessJunctionExecutor implements JunctionExecutor {
  private readonly lanes = new Map<string, Lane>();

  constructor(private readonly maxQueuedPerJunction = DEFAULT_MAX_QUEUED_PER_JUNCTION) {}

  run<T>(junctionId: string, task: () => Promise<T>): Promise<T> {
    let lane = this.lanes.get(junctionId);
    if (!lane) {
      lane = { tail: Promise.resolve(), size: 0 };
      this.lanes.set(junctionId, lane);
    }
    if (lane.size >= this.maxQueuedPerJunction) {
      return Promise.reject(new ServiceBusyError(junctionId));
    }

    const current = lane;
    current.size += 1;
    const result = current.tail.then(task);
    current.tail = result.then(
      () => undefined,
      () => undefined,
    );
    void current.tail.then(() => {
      current.size -= 1;
      if (current.size === 0 && this.lanes.get(junctionId) === current) {
        this.lanes.delete(junctionId);
      }
    });
    return result;
  }

  /** Tasks queued or running for a junction (diagnostics and tests). */
  queued(junctionId: string): number {
    return this.lanes.get(junctionId)?.size ?? 0;
  }

  /** Number of junctions with work in flight (diagnostics and tests). */
  activeJunctions(): number {
    return this.lanes.size;
  }
}
