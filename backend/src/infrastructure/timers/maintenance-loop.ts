import type { AppLogger } from '../../application/ports/app-logger.js';

/**
 * Runs a periodic safety sweep (outbox re-dispatch, overdue acknowledgement deadlines).
 * Runs never overlap: the next run is scheduled only after the previous one finished.
 */
export class MaintenanceLoop {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly task: () => Promise<void>,
    private readonly intervalMs: number,
    private readonly logger: AppLogger,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.task()
        .catch((error: unknown) => {
          this.logger.error({ err: error }, 'maintenance sweep failed');
        })
        .finally(() => {
          this.schedule();
        });
    }, this.intervalMs);
  }
}
