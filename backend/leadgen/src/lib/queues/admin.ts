// Admin operations over the queues and the dead-letter queue.

import type { Job } from "bullmq";
import { ApiError } from "../errors.js";
import { isQueueName, QUEUE_NAMES, type DeadLetterData, type QueueName } from "./names.js";
import type { Queues } from "./queues.js";

export interface DeadLetterEntry extends DeadLetterData {
  id: string;
}

export interface ReplayResult {
  queue: QueueName;
  newJobId: string;
}

export interface QueueAdmin {
  listDeadLetters(limit?: number): Promise<DeadLetterEntry[]>;
  replay(jobId: string): Promise<ReplayResult>;
  pause(queue: QueueName): Promise<void>;
  resume(queue: QueueName): Promise<void>;
}

const DLQ_STATES = ["waiting", "delayed", "failed"] as const;

export class BullQueueAdmin implements QueueAdmin {
  constructor(private readonly queues: Queues) {}

  async listDeadLetters(limit = 50): Promise<DeadLetterEntry[]> {
    const jobs: Job[] = await this.queues.deadLetter.getJobs([...DLQ_STATES], 0, limit - 1);
    return jobs
      .filter((job): job is Job => Boolean(job))
      .map((job) => ({ id: String(job.id), ...(job.data as DeadLetterData) }));
  }

  async replay(jobId: string): Promise<ReplayResult> {
    const job = await this.queues.deadLetter.getJob(jobId);
    if (!job) throw new ApiError(404, "Dead-letter job not found");
    const data = job.data as DeadLetterData;
    if (!isQueueName(data.queue)) {
      throw new ApiError(400, "Dead-letter job has an unknown origin queue", { queue: data.queue });
    }
    // The origin queue's default options restore attempts + jitter backoff.
    const newJob = await this.queues[data.queue].add("replayed", data.payload);
    await job.remove();
    return { queue: data.queue, newJobId: String(newJob.id) };
  }

  async pause(queue: QueueName): Promise<void> {
    await this.queues[queue].pause();
  }

  async resume(queue: QueueName): Promise<void> {
    await this.queues[queue].resume();
  }
}

export function queueNames(): readonly QueueName[] {
  return QUEUE_NAMES;
}
