// Serial in-process queue for background verification. The HTTP handler
// enqueues and returns immediately; GET /v1/email-guess/:id shows progress.
// Swap for BullMQ when multiple API instances must share the work.

export type VerificationTask = () => Promise<void>;

interface QueueLogger {
  error: (obj: unknown, msg: string) => void;
}

export class VerificationQueue {
  private readonly tasks: VerificationTask[] = [];
  private readonly idleWaiters: Array<() => void> = [];
  private running = false;

  constructor(private readonly logger?: QueueLogger) {}

  enqueue(task: VerificationTask): void {
    this.tasks.push(task);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const task = this.tasks.shift();
        if (!task) break;
        try {
          await task();
        } catch (err) {
          this.logger?.error({ err }, "verification task failed");
        }
      }
    } finally {
      this.running = false;
      for (const resolve of this.idleWaiters.splice(0)) resolve();
    }
  }

  /** Resolves once every queued task has finished (tests, graceful shutdown). */
  idle(): Promise<void> {
    if (!this.running && this.tasks.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }
}
