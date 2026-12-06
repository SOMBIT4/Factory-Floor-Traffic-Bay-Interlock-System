/**
 * Serialises all work for one junction (ED-017, CON-001, CON-004): tasks for the same junction
 * run one at a time in submission order; tasks for different junctions run in parallel.
 * Telemetry now, and controller feedback, timers and operator commands later, all go through
 * `run`, so they can never interleave inside one junction.
 */
export interface JunctionExecutor {
  /** Rejects with ServiceBusyError when too much work is already queued for the junction. */
  run<T>(junctionId: string, task: () => Promise<T>): Promise<T>;
}
