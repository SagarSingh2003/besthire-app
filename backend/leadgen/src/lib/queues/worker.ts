// Worker bootstrap: one Worker per queue that has a processor, the shared
// jitter backoff, and dead-lettering when a job exhausts its attempts.

import { Worker } from "bullmq";
import type { ConnectionOptions, Job, Queue } from "bullmq";
import type { BackoffOptions } from "../http/backoff.js";
import { createJobBackoffStrategy } from "./backoff.js";
import { QUEUE_NAMES, type DeadLetterData, type QueueName } from "./names.js";

export type JobProcessor = (job: Job) => Promise<void>;

interface QueueLogger {
  info: (obj: unknown, msg: string) => void;
  error: (obj: unknown, msg: string) => void;
}

export interface CreateWorkersOptions {
  connection: ConnectionOptions;
  processors: Partial<Record<QueueName, JobProcessor>>;
  deadLetter: Queue;
  concurrency?: number;
  backoff?: BackoffOptions;
  onJobExhausted?: (info: DeadLetterData) => void | Promise<void>;
  logger?: QueueLogger;
}

/** True when the job has no attempts left. */
export function isExhausted(job: Pick<Job, "attemptsMade" | "opts">): boolean {
  const maxAttempts = job.opts.attempts ?? 1;
  return job.attemptsMade >= maxAttempts;
}

export function deadLetterData(queue: QueueName, job: Job, err: Error): DeadLetterData {
  return {
    queue,
    payload: job.data,
    ...(job.id === undefined ? {} : { originalJobId: String(job.id) }),
    failedReason: err.message,
    attemptsMade: job.attemptsMade,
    failedAt: new Date().toISOString(),
  };
}

export function createWorkers(options: CreateWorkersOptions): Worker[] {
  const backoffStrategy = createJobBackoffStrategy(options.backoff);

  return QUEUE_NAMES.flatMap((name) => {
    const processor = options.processors[name];
    if (!processor) return [];

    const worker = new Worker(name, processor, {
      connection: options.connection,
      concurrency: options.concurrency ?? 2,
      settings: { backoffStrategy },
    });

    worker.on("failed", (job, err) => {
      if (!job || !isExhausted(job)) return;
      void (async () => {
        const data = deadLetterData(name, job, err);
        // Keep the dead-letter entry under a stable id so a re-delivered
        // failure event cannot duplicate it.
        await options.deadLetter.add("exhausted", data, { jobId: `${name}-${job.id}` });
        options.logger?.info({ queue: name, jobId: job.id }, "job exhausted, moved to dead-letter queue");
        await options.onJobExhausted?.(data);
        // Deliberately no company status/skipReason update here: exhausted
        // jobs stay retryable from the DLQ and are NOT marked skipped.
      })().catch((error: unknown) => {
        options.logger?.error({ err: error, queue: name }, "failed to move job to dead-letter queue");
      });
    });

    return [worker];
  });
}
