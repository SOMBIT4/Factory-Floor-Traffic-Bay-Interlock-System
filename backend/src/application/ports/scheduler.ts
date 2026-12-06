/**
 * Non-blocking timers (SCH-004). Timers never change state themselves: a wake-up only
 * enqueues a TICK for the junction through the executor, and the state machine re-derives
 * what is due from persisted deadlines (ED-017).
 */
export interface Scheduler {
  /** Ask for a TICK of `junctionId` at (or soon after) `at`. Earlier requests are kept too. */
  scheduleWakeup(junctionId: string, at: Date): void;
  /** Run `task` once after `delayMs` (delayed controller feedback, simulator latency). */
  runAfter(delayMs: number, task: () => Promise<void>): void;
  /** Cancel everything (shutdown, tests). */
  stop(): void;
}
