// Queue construction for discover / resolve-domain / enrich-company /
// guess-emails plus the dead-letter queue.

import { Queue } from "bullmq";
import type { ConnectionOptions, JobsOptions } from "bullmq";
import { DEAD_LETTER_QUEUE, QUEUE_NAMES, type QueueName } from "./names.js";
import { JOB_BACKOFF_TYPE } from "./backoff.js";

export function defaultJobOptions(attempts: number): JobsOptions {
  return {
    attempts,
    backoff: { type: JOB_BACKOFF_TYPE },
    removeOnComplete: { age: 3_600, count: 1_000 },
    removeOnFail: { age: 7 * 24 * 3_600, count: 5_000 },
  };
}

export interface CreateQueuesOptions {
  attempts?: number;
}

export function createQueues(connection: ConnectionOptions, options: CreateQueuesOptions = {}) {
  const jobOptions = defaultJobOptions(options.attempts ?? 6);
  const named = {} as Record<QueueName, Queue>;
  for (const name of QUEUE_NAMES) {
    named[name] = new Queue(name, { connection, defaultJobOptions: jobOptions });
  }
  const deadLetter = new Queue(DEAD_LETTER_QUEUE, { connection });
  return { ...named, deadLetter };
}

export type Queues = ReturnType<typeof createQueues>;

export async function closeQueues(queues: Queues): Promise<void> {
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
}
